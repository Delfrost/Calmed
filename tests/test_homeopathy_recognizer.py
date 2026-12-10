import sys
from pathlib import Path
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from homeopathy_recognizer import QwenRecognizer, ScriptRecovery, recover_scripts, split_regions
from homeopathy_final import label_final


class PassageTests(unittest.TestCase):
    def test_script_recovery_uses_only_affected_audio_and_always_requires_review(self):
        audio = np.arange(48000, dtype=np.float32) / 48000
        before = audio.tobytes()
        lines = [{"start": 0, "end": 1, "text": "No pain."},
                 {"start": 1, "end": 3, "text": "차라리 아람세 소야."}]
        recovery = Mock(return_value="चार रात मैं आराम से सोया।")
        warnings = recover_scripts(lines, audio, recovery)
        recovery.assert_called_once()
        np.testing.assert_array_equal(recovery.call_args.args[0], audio[16000:48000])
        self.assertEqual(lines[0]["text"], "No pain.")
        self.assertTrue(lines[1]["requiresReview"])
        self.assertEqual(lines[1]["recoveryOriginal"], "차라리 아람세 소야.")
        self.assertEqual(lines[1]["text"], "चार रात मैं आराम से सोया।")
        self.assertTrue(warnings)
        self.assertEqual(audio.tobytes(), before)

    def test_failed_or_short_recovery_does_not_erase_primary_words(self):
        for recovery in [Mock(return_value=""), Mock(return_value="한국어"), Mock(side_effect=RuntimeError("unavailable"))]:
            line = {"start": 0, "end": 2, "text": "한국어"}
            recover_scripts([line], np.zeros(32000), recovery)
            self.assertEqual(line["text"], "한국어")
            self.assertTrue(line["requiresReview"])
        recovery = Mock()
        recover_scripts([{"start": 0, "end": 0.5, "text": "한국어"}], np.zeros(8000), recovery)
        recovery.assert_not_called()

    def test_recovery_selects_hindi_or_english_acoustically_without_prompts(self):
        recovery = ScriptRecovery("unused-until-needed")
        model = SimpleNamespace(detect_language=Mock(return_value=(None, None, [("ko", 0.9), ("hi", 0.08), ("en", 0.02)])),
                                transcribe=Mock(return_value=([SimpleNamespace(text=" चार रात।")], None)))
        recovery.model = model
        audio = np.zeros(32000, dtype=np.float32)
        self.assertEqual(recovery(audio), "चार रात।")
        options = model.transcribe.call_args.kwargs
        self.assertEqual(options["language"], "hi")
        self.assertFalse(options["condition_on_previous_text"])
        self.assertEqual(options["temperature"], 0)
        self.assertNotIn("initial_prompt", options)
        self.assertNotIn("hotwords", options)

    def test_dense_turns_keep_audio_covered_and_calibration_separate(self):
        regions = [{"start": 0, "end": 48000}]
        pieces = split_regions(regions, [1, 2, 8000, 16000, 16001, 32000, 47000], protected_cuts=[16000])
        self.assertEqual(pieces[0]["start"], 0)
        self.assertEqual(pieces[-1]["end"], 48000)
        self.assertTrue(all(a["end"] == b["start"] for a, b in zip(pieces, pieces[1:])))
        self.assertTrue(all(not piece["start"] < 16000 < piece["end"] for piece in pieces))
        self.assertTrue(all(piece["end"] - piece["start"] >= 12800 for piece in pieces))

    def test_whisper_words_are_not_sent_to_qwen_and_pcm_stays_identical(self):
        model = object.__new__(QwenRecognizer)
        waveform = np.arange(48000, dtype=np.float32) / 48000
        before = waveform.tobytes()
        streams = []
        def create_stream():
            stream = SimpleNamespace(accept_waveform=Mock(), result=SimpleNamespace(text="No pain."))
            streams.append(stream)
            return stream
        model.recognizer = SimpleNamespace(create_stream=create_stream, decode_stream=Mock())
        with patch("faster_whisper.vad.get_speech_timestamps", return_value=[{"start": 0, "end": 48000}]):
            lines, _ = model.transcribe_regions(waveform, 0, [{"speaker": 2, "start": 1, "end": 3, "text": "WRONG DRAFT WORDS"}])
        self.assertEqual(waveform.tobytes(), before)
        self.assertEqual([line["text"] for line in lines], ["No pain."])
        self.assertEqual([line["start"] for line in lines], [0])
        self.assertTrue(all(len(stream.accept_waveform.call_args.args) == 2 for stream in streams))
        self.assertEqual(sum(len(stream.accept_waveform.call_args.args[1]) for stream in streams), len(waveform))

    def test_calibration_audio_never_enters_vad_or_final_recognition(self):
        model = object.__new__(QwenRecognizer)
        waveform = np.arange(48000, dtype=np.float32) / 48000
        stream = SimpleNamespace(accept_waveform=Mock(), result=SimpleNamespace(text="First consultation words."))
        model.recognizer = SimpleNamespace(create_stream=Mock(return_value=stream), decode_stream=Mock())
        with patch("faster_whisper.vad.get_speech_timestamps", return_value=[{"start": 0, "end": 32000}]) as vad:
            lines, _ = model.transcribe_regions(waveform, 1, [])
        np.testing.assert_array_equal(vad.call_args.args[0], waveform[16000:])
        np.testing.assert_array_equal(stream.accept_waveform.call_args.args[1], waveform[16000:])
        self.assertEqual((lines[0]["start"], lines[0]["end"]), (1, 3))

    def test_known_overlap_cannot_inherit_dominant_enrolled_voice(self):
        identifier = SimpleNamespace(identify=Mock(return_value={"speakers": [1], "warnings": [], "enrollment_valid": True}))
        lines = [{"start": 1, "end": 3, "speaker": -1, "text": "Mixed utterance"}]
        draft = [{"start": 0, "end": 3, "speaker": 1}, {"start": 1, "end": 2, "speaker": 2}]
        result = label_final(lines, bytes(96000), {"voiceSamples": ["available"]}, draft, identifier)
        self.assertEqual(result["lines"][0]["speaker"], -1)
        self.assertIn("overlapping", result["warnings"][0])


if __name__ == "__main__":
    unittest.main()
