import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from homeopathy_final import critical_tokens, decode_final, draft_wording, label_final, validate_finalization


class FinalDecodingTests(unittest.TestCase):
    def test_setup_validation_rejects_same_role_overlap_nan_and_out_of_audio(self):
        good = {"type": "finalize", "calibrationSeconds": 14,
                "voiceSamples": [{"role": "Doctor", "start": 0, "end": 4}, {"role": "Patient", "start": 4, "end": 8}]}
        self.assertEqual(validate_finalization(good, 20)["calibrationSeconds"], 14)
        for offset in [float("nan"), 21, True, -1]:
            with self.assertRaises(ValueError):
                validate_finalization({**good, "calibrationSeconds": offset}, 20)
        for role, start, end in [("Doctor", 4, 8), ("Patient", 3, 7), ("Patient", 4, 5), ("Patient", 4, 15)]:
            with self.assertRaises(ValueError):
                validate_finalization({**good, "voiceSamples": [good["voiceSamples"][0], {"role": role, "start": start, "end": end}]}, 20)

    def test_decoder_uses_audio_only_and_keeps_first_consultation_words(self):
        calls = []
        class Model:
            def transcribe(self, audio, **options):
                calls.append((len(audio), options))
                words = [SimpleNamespace(start=0, end=0.4, word=" No"), SimpleNamespace(start=0.4, end=0.9, word=" pain.")]
                return iter([SimpleNamespace(avg_logprob=-0.2, words=words)]), None
        pcm = np.full(32000, 500, dtype="<i2").tobytes()
        result = decode_final(Model(), pcm, {"calibrationSeconds": 1, "voiceSamples": []}, [])
        self.assertEqual([line["start"] for line in result["lines"]], [1])
        self.assertEqual(result["lines"][0]["text"], "No pain.")
        self.assertEqual(len(calls), 1)
        self.assertEqual(calls[0][0], 16000)
        self.assertTrue(all("initial_prompt" not in options and "hotwords" not in options and not options["condition_on_previous_text"] for _, options in calls))
        self.assertEqual(pcm, np.full(32000, 500, dtype="<i2").tobytes())

    def test_silence_produces_no_invented_words(self):
        class Model:
            def transcribe(self, *_args, **_kwargs):
                raise AssertionError("Silence must not enter the recognizer")
        result = decode_final(Model(), bytes(64000), {"calibrationSeconds": 0, "voiceSamples": []}, [])
        self.assertEqual(result["lines"], [])
        self.assertTrue(result["warnings"])

    def test_observed_noisy_negation_disagreement_requires_audio_review(self):
        lines = [{"speaker": -1, "start": 0, "end": 5, "text": "अब मुझे सुबह दर्द ही होता."}]
        original_text = lines[0]["text"]
        draft = [{"speaker": 1, "start": 0, "end": 5, "text": "Ab mujhe subah dard nahin hota."}]
        draft.append({"speaker": -2, "start": 1, "end": 2, "text": None})
        result = label_final(lines, bytes(160000), {"voiceSamples": []}, draft, None)
        self.assertTrue(result["lines"][0]["requiresReview"])
        self.assertEqual(result["lines"][0]["text"], original_text)
        self.assertIn("highlighted", result["warnings"][-1])

    def test_script_equivalent_negation_is_not_flagged_but_other_scripts_are(self):
        self.assertEqual(critical_tokens("नहीं, 334"), critical_tokens("Nahin, 334"))
        lines = [{"speaker": -1, "start": 0, "end": 5, "text": "नहीं, दर्द नहीं होता."}]
        draft = [{"speaker": 1, "start": 0, "end": 5, "text": "Nahin, dard nahin hota."}]
        self.assertNotIn("requiresReview", label_final(lines, bytes(160000), {"voiceSamples": []}, draft, None)["lines"][0])
        lines[0]["text"] = "자라침에 아람세 소야."
        self.assertTrue(label_final(lines, bytes(160000), {"voiceSamples": []}, [], None)["lines"][0]["requiresReview"])

    def test_only_aligned_draft_words_enter_a_passage_consistency_check(self):
        draft = [{"start": 0, "end": 10, "text": "How are you? No pain.", "words": [
            {"start": 0, "end": 1, "text": "How are you?"}, {"start": 5, "end": 7, "text": "No pain."}]}]
        self.assertEqual(draft_wording(draft, {"start": 0, "end": 2}), "How are you?")
        self.assertEqual(draft_wording(draft, {"start": 4, "end": 8}), "No pain.")

    def test_boundary_jitter_does_not_discard_a_correctly_matched_passage(self):
        identifier = Mock()
        identifier.identify.return_value = {"speakers": [2], "enrollment_valid": True, "warnings": []}
        line = {"speaker": -1, "start": 11.256, "end": 14.792, "text": "बहुत थकान रहती है।"}
        tracks = [{"speaker": 1, "start": 0, "end": 11.39}, {"speaker": 2, "start": 11.39, "end": 15}]
        result = label_final([dict(line)], b"", {"voiceSamples": [1, 2]}, [], identifier, voice_tracks=tracks)
        self.assertEqual(result["lines"][0]["speaker"], 2)
        tracks[0]["end"] = tracks[1]["start"] = 12
        result = label_final([dict(line)], b"", {"voiceSamples": [1, 2]}, [], identifier, voice_tracks=tracks)
        self.assertEqual(result["lines"][0]["speaker"], -1)


if __name__ == "__main__":
    unittest.main()
