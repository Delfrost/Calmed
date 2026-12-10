"""Decision/validation tests; these do not claim acoustic model accuracy."""
import importlib.util
from pathlib import Path
import unittest
from unittest.mock import Mock

import numpy as np

spec = importlib.util.spec_from_file_location("homeopathy_speakers", Path(__file__).parents[1] / "scripts/homeopathy_speakers.py")
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class SpeakerTests(unittest.TestCase):
    def setUp(self):
        self.identifier = object.__new__(module.SpeakerIdentifier)
        self.identifier._embedding = Mock()
        self.pcm = (np.sin(np.arange(16_000 * 10) * 0.09) * 4000).astype("<i2").tobytes()
        self.samples = [{"role": "Doctor", "start": 0, "end": 3}, {"role": "Patient", "start": 3, "end": 6}]
        self.spans = [{"start": 6, "end": 8}, {"start": 8, "end": 10}]

    def test_matches_audio_embeddings_and_preserves_pcm(self):
        self.identifier._embedding.side_effect = [np.array([1., 0.]), np.array([0., 1.]), np.array([0.9, 0.1]), np.array([0.1, 0.9])]
        before = bytes(self.pcm)
        result = self.identifier.identify(self.pcm, self.spans, self.samples)
        self.assertEqual(result["speakers"], [1, 2])
        self.assertEqual(self.pcm, before)

    def test_similar_enrollment_does_not_force_two_roles(self):
        self.identifier._embedding.side_effect = [np.array([1., 0.]), np.array([0.9, 0.1])]
        result = self.identifier.identify(self.pcm, self.spans, self.samples)
        self.assertEqual(result["speakers"], [-1, -1])
        self.assertIn("too similar", result["warnings"][0])
        self.assertEqual(self.identifier._embedding.call_count, 2)

    def test_unknown_voice_and_close_scores_abstain(self):
        self.identifier._embedding.side_effect = [np.array([1., 0., 0.]), np.array([0., 1., 0.]), np.array([0., 0., 1.]), np.array([0.71, 0.70, 0.])]
        self.assertEqual(self.identifier.identify(self.pcm, self.spans, self.samples)["speakers"], [-1, -1])

    def test_silent_sample_never_matches(self):
        result = self.identifier.identify(bytes(len(self.pcm)), self.spans, self.samples)
        self.assertEqual(result["speakers"], [-1, -1])
        self.identifier._embedding.assert_not_called()

    def test_invalid_ranges_and_pcm_are_rejected(self):
        for spans in [[{"start": -1, "end": 2}], [{"start": 2, "end": float("nan")}], [{"start": 2, "end": 11}]]:
            with self.assertRaises(ValueError):
                self.identifier.identify(self.pcm, spans, self.samples)
        with self.assertRaises(ValueError):
            self.identifier.identify(b"x", [], [])

    def test_no_samples_abstains_without_inference(self):
        self.assertEqual(self.identifier.identify(self.pcm, self.spans, [])["speakers"], [-1, -1])
        self.identifier._embedding.assert_not_called()

    def test_zero_and_nonfinite_embeddings_rejected(self):
        for vector in [[0, 0], [float("nan"), 1]]:
            with self.assertRaises(ValueError):
                module._unit(vector)

    def test_tracking_uses_voice_matches_without_requiring_a_pause(self):
        pcm = np.full(16000 * 8, 4000, dtype="<i2").tobytes()
        self.identifier.identify = Mock(return_value={"enrollment_valid": True, "speakers": [1] * 8 + [2] * 8})
        turns = self.identifier.track(pcm, self.samples)
        self.assertEqual([turn["speaker"] for turn in turns], [1, 2])
        self.assertEqual(turns[0]["start"], 0)
        self.assertEqual(turns[-1]["end"], 8)
        self.assertEqual(turns[0]["end"], turns[1]["start"])
        self.assertAlmostEqual(turns[1]["start"], 4, places=1)

    def test_unclear_enrollment_never_creates_artificial_turns(self):
        self.identifier.identify = Mock(return_value={"enrollment_valid": False, "speakers": [-1] * 20})
        self.assertEqual(self.identifier.track(self.pcm, self.samples), [])

    def test_consultation_turns_do_not_inherit_the_last_setup_speaker(self):
        self.identifier.identify = Mock(return_value={"enrollment_valid": True, "speakers": [1] * 8})
        turns = self.identifier.track(self.pcm, self.samples, start_at=6)
        self.assertEqual(turns, [{"start": 6.0, "end": 10.0, "speaker": 1}])
        probes = self.identifier.identify.call_args.args[1]
        self.assertTrue(all(probe["start"] >= 6 for probe in probes))

    def test_live_labels_preserve_words_and_cache_completed_audio_windows(self):
        self.identifier.identify = Mock(return_value={"enrollment_valid": True, "speakers": [1, 2]})
        labeler = module.LiveVoiceLabels(self.identifier)
        words = [{"start": 6, "end": 6.5, "text": " No pain."},
                 {"start": 8, "end": 8.5, "text": " ठीक है।"}]
        lines = [{"speaker": -1, "words": words}]
        before = bytes(self.pcm)
        result = labeler.update(self.pcm, lines, self.samples)
        self.assertTrue(result["verified_speaker_roles"])
        self.assertEqual([line["speaker"] for line in result["lines"]], [1, 2])
        self.assertEqual("".join(line["text"] for line in result["lines"]), "".join(word["text"] for word in words))
        self.assertEqual(labeler.update(self.pcm, lines, self.samples), result)
        self.assertEqual(self.identifier.identify.call_count, 1)
        self.assertEqual(self.pcm, before)

    def test_live_labels_do_not_trust_unenrolled_voice_or_upstream_default(self):
        self.identifier.identify = Mock(return_value={"enrollment_valid": False, "speakers": [-1]})
        labeler = module.LiveVoiceLabels(self.identifier)
        lines = [{"speaker": 1, "start": 6, "end": 7, "text": "Hello", "words": [
            {"start": 6, "end": 7, "text": "Hello"}]},
            {"speaker": 1, "start": 7, "end": 8, "text": "Unaligned"}]
        result = labeler.update(self.pcm, lines, self.samples)
        self.assertFalse(result["verified_speaker_roles"])
        self.assertEqual([line["speaker"] for line in result["lines"]], [-1, -1])


if __name__ == "__main__":
    unittest.main()
