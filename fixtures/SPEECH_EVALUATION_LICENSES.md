# Speech evaluation reference data

`speech-evaluation-references.json` contains frozen scoring text, not recognition prompts. `speech-evaluation-catalog.json` identifies source rows, transformations and hashes. The inference command does not open the reference file.

The additional `speech-evaluation-fresh-references.json` and `speech-evaluation-fresh-catalog.json` use the same source licenses below. Their deterministic unused rows were frozen before inference of the recovery policy; they are fresh to this development check, not known to be unseen during model pretraining.

- `hi_in-*` and `en_us-*`: Google FLEURS / Conneau et al., [source](https://huggingface.co/datasets/google/fleurs), CC-BY-4.0. Reference excerpts and their Roman-script derivatives retain that attribution.
- `mucs-*`: Diwan et al., MUCS 2021 / [OpenSLR 104](https://www.openslr.org/104/), CC-BY-SA-4.0. These excerpts and derivatives retain the original license despite the mirror's different declaration.
- `homeopathy-*`, quiet/noisy variants and the single-voice control derive from the existing fictional Calmed examples. They are synthetic controls, not real consultations.

Additional local speaker tests use Panayotov et al.'s [LibriSpeech / OpenSLR 12](https://www.openslr.org/12/), CC-BY-4.0. Their audio, like the other downloaded corpus audio and model weights, is not included in Git.

These data attributions do not relicense the application source. Public corpora may overlap a pretrained model's training data; “held out” here refers to this evaluation/calibration split, not a claim of unseen model-training data.
