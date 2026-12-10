"""Scoring regressions; no model or network needed: python -m unittest discover -s tests -p test_speech_eval.py"""
import importlib.util
from pathlib import Path
import unittest
import tempfile
import sys
from types import SimpleNamespace
from unittest.mock import Mock, patch

spec = importlib.util.spec_from_file_location("speech_eval", Path(__file__).resolve().parents[1] / "scripts/evaluate-homeopathy-speech.py")
evaluation = importlib.util.module_from_spec(spec)
spec.loader.exec_module(evaluation)


class SpeechEvaluationTest(unittest.TestCase):
    def test_indic_marks_negation_and_decimal_survive_normalization(self):
        self.assertEqual(evaluation.normalize("दर्द नहीं है। Don't take 2.5 mg!"), "दर्द नहीं है don't take 2.5 mg")
        score = evaluation.text_score("दर्द नहीं है। Take 2.5 mg.", "दर्द है। Take 5 mg.")
        self.assertEqual(score["wer"]["edits"], 2)
        self.assertEqual(len(score["negation_and_digit_errors"]), 2)
        self.assertNotEqual(evaluation.normalize("ड"), evaluation.normalize("ड़"))

    def test_punctuation_requires_correct_word_boundary(self):
        score = evaluation.text_score("No pain. Fever?", "No. Pain fever?")
        self.assertEqual(score["wer"]["rate"], 0)
        self.assertEqual(score["punctuation"]["true_positive"], 1)
        self.assertEqual(score["punctuation"]["f1"], 0.5)

    def test_silence_hallucination_remains_counted(self):
        score = evaluation.text_score("", "Thank you.")
        self.assertEqual(score["wer"]["insert"], 2)
        self.assertIsNone(score["wer"]["rate"])

    def test_coverage_and_fixed_roles_do_not_hide_label_swap(self):
        reference = [{"start": 0, "end": 1, "speaker": 1, "role": "Doctor"},
                     {"start": 1, "end": 2, "speaker": 2, "role": "Patient"}]
        predicted = [{"start": 0, "end": 1, "speaker": 7, "role": "Patient"},
                     {"start": 1, "end": 1.5, "speaker": 8, "role": "Doctor"},
                     {"start": 1.5, "end": 2, "speaker": -1, "role": "Unconfirmed"}]
        score = evaluation.speaker_score(reference, predicted, 2)
        self.assertEqual(score["coverage"], 0.75)
        self.assertEqual(score["speaker_accuracy_when_assigned"], 1)
        self.assertEqual(score["role_accuracy_when_assigned"], 0)
        self.assertEqual(score["role_coverage"], 0.75)

    def test_alignment_and_timing_failures(self):
        score = evaluation.error_rate("a b c".split(), "a wrong c extra".split())
        self.assertEqual((score["substitute"], score["insert"]), (1, 1))
        score = evaluation.timing_score([{"start": 1, "end": 2}, {"start": 0.5, "end": float('nan')}], 3)
        self.assertFalse(score["valid"])
        self.assertEqual(score["invalid_segment_indices"], [1])
        score = evaluation.timing_score([{"start": 0, "end": 1, "words": [{"start": -0.1, "end": 0.2}]}], 1)
        self.assertEqual(score['invalid_word_indices'], [0])

    def test_roman_reference_keeps_script_penalty_separate(self):
        predictions = {"profiles": {"test": {"records": [{"id": "clip", "kind": "natural", "text": "dard nahi hai.", "duration": 1, "segments": []}]}}}
        references = {"clip": {"text": "दर्द नहीं है।", "alternatives": ["dard nahi hai."]}}
        record = evaluation.score(predictions, references)["test"]["records"][0]
        self.assertEqual(record["exact_script"]["wer"]["rate"], 1)
        self.assertEqual(record["script_tolerant"]["wer"]["rate"], 0)
        self.assertEqual(record["script_tolerant"]["reference_index"], 1)

    def test_inference_rejects_reference_hints_before_loading_a_model(self):
        with tempfile.TemporaryDirectory() as directory:
            manifest = Path(directory) / 'audio.json'
            manifest.write_text('[{"id":"clip","audio":"clip.wav","transcript":"secret answer"}]', encoding='utf-8')
            with self.assertRaisesRegex(ValueError, 'keep references in a separate file'):
                evaluation.infer(SimpleNamespace(manifest=manifest))

    def test_timing_accuracy_requires_independent_word_annotations(self):
        self.assertFalse(evaluation.word_timing_score({}, [])['available'])
        reference = {'words': [{'word': 'No', 'start': 0, 'end': 0.2}, {'word': 'pain', 'start': 0.3, 'end': 0.7}]}
        actual = [{'words': [{'word': 'No', 'start': 0.1, 'end': 0.3}]}]
        score = evaluation.word_timing_score(reference, actual)
        self.assertEqual(score['matched_word_coverage'], 0.5)
        self.assertAlmostEqual(score['start_mae_seconds'], 0.1)

    def test_audio_language_policy_excludes_urdu_without_references(self):
        probabilities = [('ur', 0.8), ('hi', 0.15), ('en', 0.05)]
        self.assertEqual(evaluation.hindi_english_language(probabilities), 'hi')
        with self.assertRaises(ValueError):
            evaluation.hindi_english_language([('ur', 1)])

    def test_qwen_prefix_removal_never_hides_repetitions_or_invents_alignment(self):
        language, text = evaluation.qwen_text('language Hindi<asr_text>नहीं नहीं नहीं')
        self.assertEqual((language, text), ('Hindi', 'नहीं नहीं नहीं'))
        self.assertEqual(evaluation.qwen_text('plain words <asr_text> remain'), (None, 'plain words <asr_text> remain'))
        predictions = {'profiles': {'qwen': {'records': [{'id': 'clip', 'text': text, 'duration': 1,
                                                        'timestamps_available': False, 'segments': []}]}}}
        row = evaluation.score(predictions, {'clip': {'text': text}})['qwen']['records'][0]
        self.assertFalse(row['timing']['available'])

    def test_sherpa_qwen_uses_audio_only_and_preserves_native_text(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / 'audio.wav').write_bytes(b'fixture audio placeholder')
            (root / 'decoder.int8.onnx').write_bytes(b'fixture model placeholder')
            manifest = root / 'audio.json'
            evaluation.write_json(manifest, [{'id': 'clip', 'audio': 'audio.wav'}])
            samples = [0.0] * 160
            stream = SimpleNamespace(accept_waveform=Mock(), result=SimpleNamespace(text='नहीं नहीं नहीं', lang='Hindi'))
            recognizer = SimpleNamespace(create_stream=Mock(return_value=stream), decode_stream=Mock())
            factory = Mock(return_value=recognizer)
            module = SimpleNamespace(__version__='2.0.3', OfflineRecognizer=SimpleNamespace(from_qwen3_asr=factory))
            args = SimpleNamespace(model_path=root, manifest=manifest, threads=4, max_new_tokens=1024, output=root / 'result.json')
            with patch.dict('sys.modules', {'sherpa_onnx': module}), patch.object(evaluation, 'load_audio', return_value=samples):
                result = evaluation.infer_sherpa_qwen(args, evaluation.read_json(manifest))
            options = factory.call_args.kwargs
            self.assertEqual((options['provider'], options['num_threads'], options['hotwords']), ('cpu', 4, ''))
            self.assertEqual((options['max_total_len'], options['max_new_tokens'], options['temperature'], options['seed']), (2048, 1024, 1e-6, 42))
            self.assertNotIn('prompt', options)
            stream.accept_waveform.assert_called_once_with(16000, samples)
            recognizer.decode_stream.assert_called_once_with(stream)
            profile = result['profiles']['sherpa-qwen']
            self.assertIn('decoder.int8.onnx', profile['model_sha256'])
            record = profile['records'][0]
            self.assertEqual(record['raw_output'], 'नहीं नहीं नहीं')
            self.assertEqual(record['text'], record['raw_output'])
            self.assertFalse(record['timestamps_available'])
            self.assertEqual(record['segments'], [])
            self.assertIsNone(record['generation_cap_reached'])
            args.model_format = 'rumble'
            with patch.dict('sys.modules', {'sherpa_onnx': module}), patch.object(evaluation, 'load_audio', return_value=samples):
                evaluation.infer_sherpa_qwen(args, evaluation.read_json(manifest))
            self.assertEqual(factory.call_args.kwargs['hotwords'], '<digits><nofiller><verbatim>')
            self.assertIsNone(result['profiles']['sherpa-qwen']['expected_archive_sha256'])

    def test_passage_mode_calls_actual_production_entry_with_audio_only(self):
        with patch.object(sys, 'path', [str(Path(__file__).resolve().parents[1] / 'scripts'), *sys.path]):
            from homeopathy_recognizer import QwenRecognizer
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / 'audio.wav').write_bytes(b'fixture audio placeholder')
            manifest = root / 'audio.json'
            evaluation.write_json(manifest, [{'id': 'clip', 'audio': 'audio.wav'}])
            samples = [0.0] * 320
            stream = SimpleNamespace(accept_waveform=Mock(), result=SimpleNamespace(text='  No pain.  '))
            recognizer = SimpleNamespace(create_stream=Mock(return_value=stream), decode_stream=Mock())
            factory = Mock(return_value=recognizer)
            module = SimpleNamespace(__version__='2.0.3', OfflineRecognizer=SimpleNamespace(from_qwen3_asr=factory))
            vad = SimpleNamespace(get_speech_timestamps=Mock(return_value=[{'start': 80, 'end': 240}]),
                                  VadOptions=lambda **options: options)
            args = SimpleNamespace(model_path=root, manifest=manifest, threads=4, max_new_tokens=1024,
                                   passage_mode=True, output=root / 'result.json')
            actual_entry = QwenRecognizer.transcribe_regions
            with patch.dict('sys.modules', {'sherpa_onnx': module, 'faster_whisper': SimpleNamespace(), 'faster_whisper.vad': vad}), \
                    patch.object(evaluation, 'load_audio', return_value=samples), \
                    patch.object(QwenRecognizer, 'transcribe_regions', autospec=True, side_effect=actual_entry) as entry:
                result = evaluation.infer_sherpa_qwen(args, evaluation.read_json(manifest))
            self.assertEqual(factory.call_count, 1)
            self.assertIs(entry.call_args.args[0].recognizer, recognizer)
            self.assertIs(entry.call_args.args[1], samples)
            self.assertEqual(entry.call_args.kwargs, {'calibration_seconds': 0, 'draft': []})
            stream.accept_waveform.assert_called_once_with(16000, samples[80:240])
            record = result['profiles']['sherpa-qwen']['records'][0]
            self.assertEqual(record['segments'], [{'start': 0.005, 'end': 0.015, 'text': 'No pain.'}])
            self.assertEqual(record['timing_kind'], 'audio-region')
            self.assertFalse(record['word_timestamps_available'])
            reference = {'clip': {'text': 'No pain.', 'words': [{'word': 'No', 'start': 0.005, 'end': 0.01}]}}
            row = evaluation.score(result, reference)['sherpa-qwen']['records'][0]
            self.assertTrue(row['timing']['valid'])
            self.assertFalse(row['word_timing']['available'])

    def test_passage_mode_rejects_other_profiles_before_loading_models(self):
        with tempfile.TemporaryDirectory() as directory:
            manifest = Path(directory) / 'audio.json'
            evaluation.write_json(manifest, [{'id': 'clip', 'audio': 'audio.wav'}])
            with self.assertRaisesRegex(ValueError, '--passage-mode requires'):
                evaluation.infer(SimpleNamespace(manifest=manifest, passage_mode=True, profile=['qwen']))


if __name__ == "__main__":
    unittest.main()
