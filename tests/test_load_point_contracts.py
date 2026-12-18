import unittest
from unittest.mock import patch

from webui.backend.utils.contracts import normalize_force_point_payload, positive_integer, normalize_wind_detail
from webui.backend.services import workflow_service
from webui.backend.portable.wind import export_force_point_geometry


class LoadPointContractTests(unittest.TestCase):
    def test_wind_errors_cannot_block_geometry_contract(self):
        payload = dict(ne_per_group=6, wind_detail=dict(
            schema_version='invalid', theta_deg='invalid', terrain_crest='不适用',
            coherence_type='invalid', tower_model='invalid', dt=-1, tsim='invalid',
            wind_case_type='typhoon_full_process', holland_track_mode='csv', holland_track_csv=''))
        normalized = normalize_force_point_payload(payload)
        self.assertEqual(set(normalized['wind_detail']),
                         {'schema_version', 'source_type', 'load_mode', 'ne_per_group', 'tower_wind_level_rows'})
        self.assertEqual(normalized, normalize_force_point_payload(normalized))

    def test_blank_and_missing_group_size_use_six(self):
        for value in (None, '', '  ', 6, '6.0'):
            self.assertEqual(positive_integer(value), 6)
        self.assertEqual(normalize_force_point_payload({})['ne_per_group'], 6)

    def test_invalid_group_sizes_are_rejected_before_queueing(self):
        for value in (0, -2, 2.7, True, False, 'abc', float('inf'), float('nan'), 9007199254740992):
            with self.subTest(value=value), patch.object(workflow_service, 'start_task') as queue:
                with self.assertRaisesRegex(ValueError, 'positive integer'):
                    workflow_service.build_force_points('not-written', {'ne_per_group': value})
                queue.assert_not_called()

    def test_export_rejects_invalid_count_before_opening_case(self):
        with self.assertRaisesRegex(ValueError, 'positive integer'):
            export_force_point_geometry('case-does-not-exist.json', 'not-created', ne_per_group=2.7)

    def test_legacy_geometry_aliases_remain_compatible(self):
        rows = [{'scope': 'all', 'target': '', 'levels': '10 20'}]
        payload = normalize_force_point_payload(dict(nePerGroup='3', windDetail={'towerWindLevelRows': rows},
                                                    caseOverride={'model_detail': {}}))
        self.assertEqual(payload['ne_per_group'], 3)
        self.assertEqual(payload['wind_detail']['tower_wind_level_rows'], rows)
        rows[0]['levels'] = '30'
        self.assertEqual(payload['wind_detail']['tower_wind_level_rows'][0]['levels'], '10 20')

    def test_incomplete_override_is_rejected(self):
        for rows in ('bad', [1], [{'levels': '10 20'}]):
            with self.subTest(rows=rows), self.assertRaises(ValueError):
                normalize_force_point_payload({'wind_detail': {'tower_wind_level_rows': rows}})

    def test_worker_submission_uses_only_geometry(self):
        with patch.object(workflow_service, 'start_task', return_value={'task_id': 'intercepted'}) as queue:
            result = workflow_service.build_force_points_python('project', dict(ne_per_group=3,
                wind_detail={'terrain_crest': 'bad', 'coherence_type': 'bad', 'tower_model': 'bad'}))
        self.assertEqual(result['task_id'], 'intercepted')
        project, task_type, payload, worker = queue.call_args.args
        self.assertEqual((project, task_type, payload['ne_per_group']), ('project', 'load_force_points', 3))
        self.assertNotIn('coherence_type', payload['wind_detail'])

    def test_wind_contract_still_rejects_invalid_wind(self):
        for detail in ({'theta_deg': 'bad'}, {'coherence_type': 'bad'}, {'tower_model': 'bad'}):
            with self.subTest(detail=detail), self.assertRaises(ValueError):
                normalize_wind_detail(detail, edition='FYP')

    def test_cfd_ignores_inactive_stochastic_fields(self):
        detail = normalize_wind_detail(dict(schema_version=2, source_type='cfd_velocity',
            coherence_type='bad', input_angle_value='bad', theta_deg='bad', dt='', tsim='',
            terrain_crest='bad', u_ref='', z_ref='', wind_case_type='typhoon_full_process',
            holland_track_mode='csv', holland_track_csv='', rho_air=1.225), edition='FYP')
        self.assertEqual(detail['theta_deg'], 0)
        self.assertEqual(detail['rho_air'], 1.225)
        self.assertNotIn('dt', detail)
        self.assertNotIn('u_ref', detail)
        self.assertNotIn('holland_track_mode', detail)
        self.assertEqual(detail, normalize_wind_detail(detail, edition='FYP'))

    def test_decimal_cfd_samples_retain_exact_endpoint(self):
        import numpy as np
        from webui.backend.portable.wind import _upsample_cfd_velocity
        time = np.arange(33)*.1
        velocity = np.stack([time, 2*time, 3*time], axis=1)[:,None,:]
        output_time, output_velocity, dt = _upsample_cfd_velocity(time, velocity, 4)
        self.assertEqual(len(output_time), 129)
        self.assertEqual(output_time[-1], time[-1])
        np.testing.assert_allclose(output_velocity[::4], velocity)
        np.testing.assert_allclose(output_velocity[-1], velocity[-1])
        self.assertGreater(dt, 0)
