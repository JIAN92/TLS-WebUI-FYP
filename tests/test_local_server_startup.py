import json
import os
import socket
import threading
import unittest
from http.server import ThreadingHTTPServer
from unittest.mock import Mock, patch

from webui.backend import main


class LocalServerTests(unittest.TestCase):
    def test_discovery_checks_later_same_root_before_binding_earlier_free_port(self):
        with patch.object(main, '_same_instance', side_effect=lambda url, **kw: url.endswith(':9203')), \
             patch.object(main, 'ExclusiveThreadingHTTPServer') as constructor:
            server, url = main.select_local_server('127.0.0.1', 9201, 3)
        self.assertIsNone(server)
        self.assertEqual(url, 'http://127.0.0.1:9203')
        constructor.assert_not_called()

    def test_occupied_foreign_listener_is_skipped_without_sharing_address(self):
        foreign = ThreadingHTTPServer(('127.0.0.1', 0), main.Handler)
        self.addCleanup(foreign.server_close)
        port = foreign.server_address[1]
        with patch.object(main, '_same_instance', return_value=False):
            server, url = main.select_local_server('127.0.0.1', port, 4)
        self.addCleanup(server.server_close)
        self.assertGreater(server.server_address[1], port)
        self.assertEqual(url, 'http://127.0.0.1:%d' % server.server_address[1])

    def test_exclusive_listener_rejects_second_reusable_http_server(self):
        server = main.ExclusiveThreadingHTTPServer(('127.0.0.1', 0), main.Handler)
        self.addCleanup(server.server_close)
        with self.assertRaises(OSError):
            ThreadingHTTPServer(server.server_address, main.Handler)

    def test_exhausted_range_does_not_open_unrelated_instance(self):
        foreign = ThreadingHTTPServer(('127.0.0.1', 0), main.Handler)
        self.addCleanup(foreign.server_close)
        with patch.object(main, '_same_instance', return_value=False):
            with self.assertRaisesRegex(OSError, 'No available local port'):
                main.select_local_server('127.0.0.1', foreign.server_address[1], 0)

    def test_build_and_data_root_identity_must_both_match(self):
        expected = main.identity(main.APP_BUILD_ID, main.APP_EDITION)
        for changed in ('build_id', 'data_root_id', 'edition'):
            actual = dict(expected, **{changed: 'unrelated'})
            response = Mock()
            response.__enter__ = Mock(return_value=response)
            response.__exit__ = Mock(return_value=False)
            response.read.return_value = json.dumps(actual).encode()
            with patch.object(main, 'urlopen', return_value=response):
                self.assertFalse(main._same_instance('http://127.0.0.1:9201'))

    def test_live_same_instance_is_reused_at_exact_running_address(self):
        server = main.ExclusiveThreadingHTTPServer(('127.0.0.1', 0), main.Handler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            reused, url = main.select_local_server('127.0.0.1', server.server_address[1], 0)
            self.assertIsNone(reused)
            self.assertEqual(url, 'http://127.0.0.1:%d' % server.server_address[1])
        finally:
            server.shutdown()
            server.server_close()
            thread.join(timeout=2)

    def test_repeated_launch_opens_discovered_address_without_recovery(self):
        url = 'http://127.0.0.2:8784'
        with patch.dict(os.environ, {'TLS_WEBUI_NO_BROWSER': '0'}), \
             patch.object(main, 'select_local_server', return_value=(None, url)), \
             patch.object(main.webbrowser, 'open') as open_browser, \
             patch('webui.backend.services.task_execution_service.recover_interrupted') as recover:
            main.main()
        open_browser.assert_called_once_with(url, new=2, autoraise=True)
        recover.assert_not_called()

    def test_racing_same_instance_is_rechecked_after_bind_failure(self):
        with patch.object(main, '_same_instance', side_effect=[False, True]), \
             patch.object(main, 'ExclusiveThreadingHTTPServer', side_effect=OSError(10048, 'occupied')):
            server, url = main.select_local_server('127.0.0.1', 9201, 0)
        self.assertIsNone(server)
        self.assertEqual(url, 'http://127.0.0.1:9201')
