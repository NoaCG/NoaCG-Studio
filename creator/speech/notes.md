The speech model that NoaCG Creator downloads when a person chooses its own dictation. Creator checks each file against the list it came with. There is nothing here to install by hand.

**The model:** Parakeet TDT 0.6B v3 by NVIDIA, https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3, licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/legalcode.en)

**Changes:** the makers of sherpa-onnx converted it to ONNX and reduced it to 8 bits (https://github.com/k2-fsa/sherpa-onnx/releases/tag/asr-models, file sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8). Here each file is only packed with gzip. NVIDIA does not endorse NoaCG.

**The speech detector** (silero_vad.onnx): Silero VAD by the Silero Team, https://github.com/snakers4/silero-vad, MIT licence, in LICENCES.txt.

The program that runs the model is not here. It comes from npm.
