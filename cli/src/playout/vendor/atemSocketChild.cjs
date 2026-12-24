/*!
 * atem-connection 3.11.1, dist/lib/atemSocketChild.js, unchanged below this header.
 * https://github.com/nrkno/sofie-atem-connection (npm: atem-connection)
 *
 * Only this file is carried: the connection to a Blackmagic ATEM over UDP. The rest of the package
 * needs a native font library and worker files, neither of which NoaCG Bridge uses or can pack into
 * one exe.
 *
 * MIT License
 *
 * Copyright (c) 2023 Norsk rikskringkasting AS
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.AtemSocketChild = exports.PacketFlag = exports.ConnectionState = exports.COMMAND_CONNECT_HELLO = exports.DEFAULT_MAX_RECONNECT_DELAY = void 0;
/**
 * Note: this file wants as few imports as possible, as it gets loaded in a worker-thread and may require its own webpack bundle
 */
const dgram_1 = require("dgram");
const net_1 = require("net");
const dns_1 = require("dns");
const perf_hooks_1 = require("perf_hooks");
const IN_FLIGHT_TIMEOUT = 60; // ms
const CONNECTION_TIMEOUT = 5000; // ms
const CONNECTION_RETRY_INTERVAL = 1000; // ms
/** The default upper limit for the backoff between connection attempts */
exports.DEFAULT_MAX_RECONNECT_DELAY = 30000; // ms
const RETRANSMIT_INTERVAL = 10; // ms
const MAX_PACKET_RETRIES = 10;
const MAX_PACKET_ID = 1 << 15; // Atem expects 15 not 16 bits before wrapping
const MAX_PACKET_PER_ACK = 16;
/**
 * How far ahead of the expected packet id an inbound packet may be and still get buffered, which also bounds the
 * buffer size. The atem keeps resending unacked packets, so this only needs to cover its unacked window (observed
 * ~20-30 packets deep when one packet was lost at 50 packets/s). Packets are at most 2047 bytes, so this is <512KB.
 */
const MAX_OUT_OF_ORDER_PACKETS = 256;
/**
 * During a download the atem sends bursts of up to ~76 packets (~106KB) far faster than they get read. The default
 * receive buffer (208KB on Linux, which includes per packet overhead) overflows, and every dropped packet stalls the
 * transfer until the atem retransmits it ~60ms later. Measured on a Constellation, this makes a 1080p still download
 * about 40% faster, with no packets dropped.
 */
const RECEIVE_BUFFER_SIZE = 1024 * 1024;
exports.COMMAND_CONNECT_HELLO = Buffer.from([
    0x10, 0x14, 0x53, 0xab, 0x00, 0x00, 0x00, 0x00, 0x00, 0x3a, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
    0x00,
]);
var ConnectionState;
(function (ConnectionState) {
    ConnectionState[ConnectionState["Closed"] = 0] = "Closed";
    ConnectionState[ConnectionState["SynSent"] = 1] = "SynSent";
    ConnectionState[ConnectionState["Established"] = 2] = "Established";
    /** Disconnected by the user (by calling `disconnect()`) */
    ConnectionState[ConnectionState["Disconnected"] = 3] = "Disconnected";
})(ConnectionState = exports.ConnectionState || (exports.ConnectionState = {}));
var PacketFlag;
(function (PacketFlag) {
    PacketFlag[PacketFlag["AckRequest"] = 1] = "AckRequest";
    PacketFlag[PacketFlag["NewSessionId"] = 2] = "NewSessionId";
    PacketFlag[PacketFlag["IsRetransmit"] = 4] = "IsRetransmit";
    PacketFlag[PacketFlag["RetransmitRequest"] = 8] = "RetransmitRequest";
    PacketFlag[PacketFlag["AckReply"] = 16] = "AckReply";
})(PacketFlag = exports.PacketFlag || (exports.PacketFlag = {}));
class AtemSocketChild {
    constructor(options, onDisconnect, onLog, onCommandReceived, onCommandAcknowledged) {
        /** Connection attempts since the last successful one, for the backoff */
        this._reconnectAttempts = 0;
        /** When the next connection attempt is due, while not connected */
        this._nextAttemptAt = 0;
        this._connectionState = ConnectionState.Closed;
        this._nextSendPacketId = 1;
        this._sessionId = 0;
        /** Incremented on every restart and disconnect, so a restart waiting on a dns lookup can tell it has been superseded */
        this._restartGeneration = 0;
        this._lastReceivedAt = perf_hooks_1.performance.now();
        this._lastReceivedPacketId = 0;
        /** Payloads of AckRequest packets that arrived ahead of sequence, keyed by packet id */
        this._outOfOrderPackets = new Map();
        this._inFlight = [];
        this._receivedWithoutAck = 0;
        this._warnedReceiveBufferSize = false;
        this._debugBuffers = options.debugBuffers;
        this._maxReconnectDelay = options.maxReconnectDelay ?? exports.DEFAULT_MAX_RECONNECT_DELAY;
        this._host = options.address;
        this._address = options.address;
        this._port = options.port;
        this.onDisconnect = onDisconnect;
        this.onLog = onLog;
        this.onCommandsReceived = onCommandReceived;
        this.onPacketsAcknowledged = onCommandAcknowledged;
        this._socket = this._createSocket();
    }
    startTimers() {
        if (!this._reconnectTimer) {
            this._reconnectTimer = setInterval(() => {
                const now = perf_hooks_1.performance.now();
                if (this._connectionState !== ConnectionState.Established) {
                    // Still trying to connect, so retry with a backoff
                    if (now < this._nextAttemptAt)
                        return;
                    this.restartConnection().catch((e) => {
                        this.log(`Reconnect failed: ${e}`);
                    });
                    return;
                }
                const heardRecently = this._lastReceivedAt + CONNECTION_TIMEOUT > now;
                const inboundStalled = this._outOfOrderStalledSince !== undefined &&
                    this._outOfOrderStalledSince + CONNECTION_TIMEOUT <= now;
                if (heardRecently && !inboundStalled) {
                    // We heard from the atem recently, and the inbound stream is not stuck behind a lost packet
                    return;
                }
                if (inboundStalled) {
                    this.log(`Inbound stalled waiting for packet ${(this._lastReceivedPacketId + 1) % MAX_PACKET_ID}`);
                }
                this.restartConnection().catch((e) => {
                    this.log(`Reconnect failed: ${e}`);
                });
            }, CONNECTION_RETRY_INTERVAL);
        }
    }
    async connect(address, port) {
        // A new connection starts without any backoff
        this._reconnectAttempts = 0;
        this._host = address;
        this._address = address;
        this._port = port;
        return this.restartConnection();
    }
    async disconnect() {
        // Abort any restart which is in progress
        this._restartGeneration++;
        this._clearTimers();
        // Update the state immediately, so that a connect() made while the socket is closing creates a new one
        this._connectionState = ConnectionState.Disconnected;
        this._clearOutOfOrderPackets();
        await this._closeSocket();
        return this.onDisconnect();
    }
    _clearTimers() {
        if (this._retransmitTimer) {
            clearTimeout(this._retransmitTimer);
            this._retransmitTimer = undefined;
        }
        if (this._reconnectTimer) {
            clearInterval(this._reconnectTimer);
            this._reconnectTimer = undefined;
        }
    }
    async restartConnection() {
        const generation = ++this._restartGeneration;
        this._clearTimers();
        const wasEstablished = this._connectionState === ConnectionState.Established;
        if (wasEstablished) {
            this._recreateSocket();
        }
        else if (this._connectionState === ConnectionState.Disconnected) {
            this._createSocket();
        }
        // Reset everything before waiting on anything, so that nothing still being handled for the old connection (such as
        // the rest of the packet which triggered this restart) can act on it
        this._connectionState = ConnectionState.Closed;
        this._nextSendPacketId = 1;
        this._sessionId = 0;
        this._inFlight = [];
        this._receivedWithoutAck = 0;
        this._clearOutOfOrderPackets();
        this.log('reconnect');
        if (wasEstablished) {
            await this.onDisconnect();
            // Disconnected, or another restart was started while waiting
            if (generation !== this._restartGeneration)
                return;
        }
        if ((0, net_1.isIP)(this._host)) {
            this._address = this._host;
        }
        else {
            // Resolve the hostname for every attempt, to pick up the device changing ip. Otherwise dgram does a dns lookup for
            // every packet sent, and inbound packets can't be checked against the address.
            // The timers are stopped, so nothing will restart the connection while this is waiting
            const address = await this._lookupHost(this._host);
            // Disconnected, or another restart was started while waiting
            if (generation !== this._restartGeneration)
                return;
            // On failure keep the last known address, which is the hostname itself if it has never resolved
            if (address)
                this._address = address;
        }
        // Back off exponentially while the atem isn't answering, from CONNECTION_RETRY_INTERVAL up to the maximum.
        // The attempts are capped, just to keep the maths finite
        const delay = Math.min(CONNECTION_RETRY_INTERVAL * 2 ** this._reconnectAttempts, this._maxReconnectDelay);
        this._reconnectAttempts = Math.min(this._reconnectAttempts + 1, 30);
        this._nextAttemptAt = perf_hooks_1.performance.now() + delay;
        this.startTimers();
        // Try doing reconnect
        this._sendPacket(exports.COMMAND_CONNECT_HELLO);
        this._connectionState = ConnectionState.SynSent;
    }
    async _lookupHost(host) {
        try {
            const result = await dns_1.promises.lookup(host, { family: 4 });
            return result.address;
        }
        catch (e) {
            this.log(`Failed to resolve ${host}: ${e}`);
            return undefined;
        }
    }
    log(message) {
        // tslint:disable-next-line: no-floating-promises
        void this.onLog(message);
    }
    sendPackets(packets) {
        // Packets sent before the connection is established would be silently dropped by the next reconnect attempt,
        // leaving the caller waiting forever for an ack
        if (this._connectionState !== ConnectionState.Established)
            throw new Error('Not connected');
        for (const packet of packets) {
            this.sendPacket(packet.payload, packet.trackingId);
        }
    }
    sendPacket(payload, trackingId) {
        const payloadLength = payload.length;
        const packetId = this._nextSendPacketId++;
        if (this._nextSendPacketId >= MAX_PACKET_ID)
            this._nextSendPacketId = 0;
        const opcode = PacketFlag.AckRequest << 11;
        const buffer = Buffer.alloc(12 + payloadLength, 0);
        buffer.writeUInt16BE(opcode | (payloadLength + 12), 0); // Opcode & Length
        buffer.writeUInt16BE(this._sessionId, 2);
        buffer.writeUInt16BE(packetId, 10);
        buffer.set(payload, 12);
        this._sendPacket(buffer);
        this._inFlight.push({
            packetId,
            trackingId,
            lastSent: perf_hooks_1.performance.now(),
            payload: buffer,
            resent: 0,
        });
        this._triggerRetransmitTimer();
    }
    _recreateSocket() {
        this._closeSocket().catch((_err) => {
            // do nothing because it always resolves
        });
        return this._createSocket();
    }
    async _closeSocket() {
        if (this._ackTimer) {
            clearTimeout(this._ackTimer);
            delete this._ackTimer;
        }
        return new Promise((resolve) => {
            try {
                this._socket.close(() => resolve());
            }
            catch (err) {
                this.log(`Error closing socket: ${err}`);
                resolve();
            }
        });
    }
    _createSocket() {
        const socket = (0, dgram_1.createSocket)({ type: 'udp4', recvBufferSize: RECEIVE_BUFFER_SIZE });
        this._socket = socket;
        this._socket.on('listening', () => this._checkReceiveBufferSize(socket));
        this._socket.bind();
        this._socket.on('message', (packet, rinfo) => this._receivePacket(packet, rinfo));
        this._socket.on('error', (err) => {
            this.log(`Connection error: ${err}`);
            if (this._connectionState === ConnectionState.Established) {
                // If connection is open, then restart. Otherwise the reconnectTimer will handle it
                this.restartConnection().catch((e) => {
                    this.log(`Failed to restartConnection: ${e?.message ?? e}`);
                });
            }
        });
        return this._socket;
    }
    /** The OS can silently cap the receive buffer size, which slows down downloads */
    _checkReceiveBufferSize(socket) {
        if (this._warnedReceiveBufferSize)
            return;
        try {
            const size = socket.getRecvBufferSize();
            if (size < RECEIVE_BUFFER_SIZE) {
                this._warnedReceiveBufferSize = true;
                this.log(`UDP receive buffer is limited to ${size} bytes by the OS, so downloads may be slower. On Linux, raise net.core.rmem_max to at least ${RECEIVE_BUFFER_SIZE}`);
            }
        }
        catch (_e) {
            // Not supported, so nothing to check
        }
    }
    _isPacketCoveredByAck(ackId, packetId) {
        const tolerance = MAX_PACKET_ID / 2;
        const pktIsShortlyBefore = packetId < ackId && packetId + tolerance > ackId;
        const pktIsShortlyAfter = packetId > ackId && packetId < ackId + tolerance;
        const pktIsBeforeWrap = packetId > ackId + tolerance;
        return packetId === ackId || ((pktIsShortlyBefore || pktIsBeforeWrap) && !pktIsShortlyAfter);
    }
    _receivePacket(packet, rinfo) {
        if (this._debugBuffers)
            this.log(`RECV ${packet.toString('hex')}`);
        // Ignore anything not from the atem. The address can only be checked when it is an ip, as rinfo holds the resolved ip
        if ((0, net_1.isIP)(this._address) && rinfo.address !== this._address)
            return;
        // Too short to contain a header
        if (packet.length < 12)
            return;
        const length = packet.readUInt16BE(0) & 0x07ff;
        if (length !== rinfo.size)
            return;
        this._lastReceivedAt = perf_hooks_1.performance.now();
        const flags = packet.readUInt8(0) >> 3;
        this._sessionId = packet.readUInt16BE(2);
        const remotePacketId = packet.readUInt16BE(10);
        // Send hello answer packet when receive connect flags
        if (flags & PacketFlag.NewSessionId) {
            // Not expecting a handshake, as a restart is in progress (or a disconnect). It is a late reply to an older hello
            if (this._connectionState === ConnectionState.Closed ||
                this._connectionState === ConnectionState.Disconnected)
                return;
            this._connectionState = ConnectionState.Established;
            this._reconnectAttempts = 0;
            this._lastReceivedPacketId = remotePacketId;
            this._clearOutOfOrderPackets();
            this._sendAck(remotePacketId);
            return;
        }
        const ps = [];
        if (this._connectionState === ConnectionState.Established) {
            // Device asked for retransmit
            if (flags & PacketFlag.RetransmitRequest) {
                const fromPacketId = packet.readUInt16BE(6);
                this.log(`Retransmit request: ${fromPacketId}`);
                ps.push(this._retransmitFrom(fromPacketId));
            }
        }
        // The retransmit request may have restarted the connection, in which case the rest of the packet is for the old one
        if (this._connectionState === ConnectionState.Established) {
            // Got a packet that needs an ack. Ids are only 15 bits, anything larger is malformed and could never be drained
            if (flags & PacketFlag.AckRequest && remotePacketId < MAX_PACKET_ID) {
                const distance = (remotePacketId - this._lastReceivedPacketId + MAX_PACKET_ID) % MAX_PACKET_ID;
                // Check if it next in the sequence
                if (distance === 1) {
                    this._lastReceivedPacketId = remotePacketId;
                    // It might have commands
                    if (length > 12) {
                        ps.push(this.onCommandsReceived(packet.subarray(12), remotePacketId));
                    }
                    // Deliver any buffered packets which are now in sequence
                    let drained = 0;
                    let nextPacketId = (this._lastReceivedPacketId + 1) % MAX_PACKET_ID;
                    let nextPayload = this._outOfOrderPackets.get(nextPacketId);
                    while (nextPayload) {
                        this._outOfOrderPackets.delete(nextPacketId);
                        this._lastReceivedPacketId = nextPacketId;
                        drained++;
                        if (nextPayload.length > 0) {
                            ps.push(this.onCommandsReceived(nextPayload, nextPacketId));
                        }
                        nextPacketId = (nextPacketId + 1) % MAX_PACKET_ID;
                        nextPayload = this._outOfOrderPackets.get(nextPacketId);
                    }
                    // Progress was made, so restart the stall clock for any packets still waiting behind a new gap
                    this._outOfOrderStalledSince = this._outOfOrderPackets.size > 0 ? perf_hooks_1.performance.now() : undefined;
                    if (drained > 0) {
                        // Ack immediately, so the atem stops retransmitting what we now have
                        this._sendAckNow();
                    }
                    else {
                        this._sendOrQueueAck();
                    }
                }
                else if (distance > 1 && distance <= MAX_OUT_OF_ORDER_PACKETS) {
                    // It is ahead of sequence, so hold onto it until the gap is filled
                    if (!this._outOfOrderPackets.has(remotePacketId)) {
                        if (this._outOfOrderPackets.size === 0)
                            this._outOfOrderStalledSince = perf_hooks_1.performance.now();
                        this._outOfOrderPackets.set(remotePacketId, packet.subarray(12));
                    }
                }
                else if (this._isPacketCoveredByAck(this._lastReceivedPacketId, remotePacketId)) {
                    // We got a retransmit of something we have already acked, so reack it
                    this._sendOrQueueAck();
                }
            }
            // Device ack'ed our packet
            if (flags & PacketFlag.AckReply) {
                const ackPacketId = packet.readUInt16BE(4);
                const ackedCommands = [];
                this._inFlight = this._inFlight.filter((pkt) => {
                    if (this._isPacketCoveredByAck(ackPacketId, pkt.packetId)) {
                        ackedCommands.push({
                            packetId: pkt.packetId,
                            trackingId: pkt.trackingId,
                        });
                        return false;
                    }
                    else {
                        // Not acked yet
                        return true;
                    }
                });
                this._triggerRetransmitTimer();
                ps.push(this.onPacketsAcknowledged(ackedCommands));
                // this.log(`${Date.now()} Got ack ${ackPacketId} Remaining=${this._inFlight.length}`)
            }
        }
        Promise.all(ps).catch((e) => {
            this.log(`Failed to receivePacket: ${e?.message ?? e}`);
        });
    }
    _sendPacket(packet) {
        if (this._debugBuffers)
            this.log(`SEND ${packet.toString('hex')}`);
        this._socket.send(packet, 0, packet.length, this._port, this._address);
    }
    _clearOutOfOrderPackets() {
        this._outOfOrderPackets.clear();
        this._outOfOrderStalledSince = undefined;
    }
    _sendOrQueueAck() {
        this._receivedWithoutAck++;
        if (this._receivedWithoutAck >= MAX_PACKET_PER_ACK) {
            this._sendAckNow();
        }
        else if (!this._ackTimer) {
            this._ackTimer = setTimeout(() => {
                delete this._ackTimer;
                this._receivedWithoutAck = 0;
                this._sendAck(this._lastReceivedPacketId);
            }, 5);
        }
    }
    _sendAckNow() {
        this._receivedWithoutAck = 0;
        if (this._ackTimer) {
            clearTimeout(this._ackTimer);
            delete this._ackTimer;
        }
        this._sendAck(this._lastReceivedPacketId);
    }
    _sendAck(packetId) {
        const opcode = PacketFlag.AckReply << 11;
        const length = 12;
        const buffer = Buffer.alloc(length, 0);
        buffer.writeUInt16BE(opcode | length, 0);
        buffer.writeUInt16BE(this._sessionId, 2);
        buffer.writeUInt16BE(packetId, 4);
        this._sendPacket(buffer);
    }
    async _retransmitFrom(fromId) {
        // this.log(`Resending from ${fromId} to ${this._inFlight.length > 0 ? this._inFlight[this._inFlight.length - 1].packetId : '-'}`)
        // The atem will ask for MAX_PACKET_ID to be retransmitted when it really wants 0
        fromId = fromId % MAX_PACKET_ID;
        const fromIndex = this._inFlight.findIndex((pkt) => pkt.packetId === fromId);
        if (fromIndex === -1) {
            // fromId is not inflight, so we cannot resend. only fix is to abort
            this.log(`Unable to resend: ${fromId}`);
            await this.restartConnection();
        }
        else {
            this.log(`Resending from ${fromId} to ${this._inFlight[this._inFlight.length - 1].packetId}`);
            // Resend from the requested
            const now = perf_hooks_1.performance.now();
            for (let i = fromIndex; i < this._inFlight.length; i++) {
                const sentPacket = this._inFlight[i];
                if (sentPacket.packetId === fromId || !this._isPacketCoveredByAck(fromId, sentPacket.packetId)) {
                    sentPacket.lastSent = now;
                    sentPacket.resent++;
                    // this.log(`${Date.now()} Resending ${sentPacket.packetId} Last=${this._nextSendPacketId - 1}`)
                    this._sendPacket(sentPacket.payload);
                }
            }
        }
    }
    _triggerRetransmitTimer() {
        if (!this._inFlight.length) {
            if (this._retransmitTimer) {
                clearTimeout(this._retransmitTimer);
                delete this._retransmitTimer;
            }
            return;
        }
        if (!this._retransmitTimer) {
            this._retransmitTimer = setTimeout(() => {
                delete this._retransmitTimer;
                this._checkForRetransmit().catch((e) => {
                    this.log(`Failed to retransmit: ${e?.message ?? e}`);
                });
            }, RETRANSMIT_INTERVAL);
        }
    }
    async _checkForRetransmit() {
        if (!this._inFlight.length)
            return;
        this._triggerRetransmitTimer();
        const now = perf_hooks_1.performance.now();
        for (const sentPacket of this._inFlight) {
            if (sentPacket.lastSent + IN_FLIGHT_TIMEOUT < now) {
                if (sentPacket.resent <= MAX_PACKET_RETRIES &&
                    this._isPacketCoveredByAck(this._nextSendPacketId, sentPacket.packetId)) {
                    this.log(`Retransmit from timeout: ${sentPacket.packetId}`);
                    // Retransmit the packet and anything after it
                    return this._retransmitFrom(sentPacket.packetId);
                }
                else {
                    // A packet has timed out, so we need to reset to avoid getting stuck
                    this.log(`Packet timed out: ${sentPacket.packetId}`);
                    return this.restartConnection();
                }
            }
        }
        return Promise.resolve();
    }
}
exports.AtemSocketChild = AtemSocketChild;
