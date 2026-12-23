// Starts a person's own agent for a project, with the NoaCG tools.
import { spawn } from 'node:child_process';
import { agentEnv, AS_NODE, findAgent, launch, noacgEntry } from './agents.mjs';
import { AgentSession } from './session.mjs';

const WHY_NOT = {
  older: (agent, version) => `${agent.name} ${version} is too old for Creator. Update it: ${agent.update}`,
  newer: (agent, version) => `${agent.name} ${version} is newer than Creator knows. Creator needs an update first.`,
};

/** @returns {Promise<{ id: string, name: string, version: string|null, file: string|null, problem: string|null, help: string }>} */
export async function look(agent) {
  const found = await findAgent(agent);
  return {
    id: agent.id,
    name: agent.name,
    version: found?.version ?? null,
    file: found?.file ?? null,
    problem: !found ? `${agent.name} is not installed` : found.fit === 'ok' ? null : WHY_NOT[found.fit](agent, found.version),
    help: found ? '' : agent.install,
  };
}

/** The NoaCG tools for one project: they stay inside it, save to no library, and take in the pictures
 *  that the agent's own image model made. */
export const toolServer = (agent, project, env = process.env) => {
  const pictures = agent.pictures?.(env);
  return { name: 'noacg', command: process.execPath, args: [noacgEntry(), 'mcp', '--root', project, '--no-save', ...(pictures ? ['--pictures-from', pictures] : [])], env: Object.entries(AS_NODE).map(([name, value]) => ({ name, value })) };
};

export async function connect({ agent, project, resume, answer, ask, onEvent }) {
  const { file, problem, help } = await look(agent);
  if (problem) throw new Error([problem, help].filter(Boolean).join('. '));
  const { env } = agentEnv();
  const start = launch(agent, file, env);
  try {
    return await AgentSession.start({
      agent, start, project, resume, answer, ask, onEvent,
      env: { ...env, ...start.env },
      mcpServers: [toolServer(agent, project, env)],
    });
  } catch (error) {
    if (/authenticat|log ?in|sign ?in/i.test(error.message)) error.message = `${error.message}. ${agent.signIn}`;
    throw error;
  }
}

/** Opens the official program's own sign-in in a window of its own. Creator sees nothing of it.
 *  @returns {Promise<void>} when that window is closed */
export async function signIn(agent, { windows = process.platform === 'win32', file } = {}) {
  if (!windows) throw new Error(agent.signIn);
  const program = file ?? (await look(agent)).file;
  if (!program) throw new Error(`${agent.name} is not installed. ${agent.install}`);
  // The window stays open when something went wrong, so that it can be read.
  const inside = `""${program}" ${agent.signInArgs.join(' ')} || pause"`;
  const child = spawn(process.env.ComSpec ?? 'cmd.exe', ['/d', '/s', '/c', `"start "${agent.name}" /wait cmd /d /s /c ${inside}"`], { env: agentEnv().env, stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: true });
  await new Promise((resolve, reject) => { child.once('exit', resolve); child.once('error', reject); });
}
