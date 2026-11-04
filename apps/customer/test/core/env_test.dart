import 'package:flutter_test/flutter_test.dart';
import 'package:jack_customer/core/config/env.dart';

void main() {
  group('Env.privacyPolicyUrl', () {
    test('drops the version prefix instead of appending to it', () {
      // Only the compile-time default is reachable here - `apiUrl` is a const
      // from `String.fromEnvironment`, so a test cannot vary it. The default is
      // the case that matters anyway: the mistake this guards is
      // `/api/v1/legal/privacy`, which is a 404 the global prefix excludes, and
      // a double slash, which some hosts redirect and some do not.
      expect(Env.apiUrl, 'http://10.0.2.2:4000/api/v1');
      expect(Env.privacyPolicyUrl, 'http://10.0.2.2:4000/legal/privacy');
    });

    test('is a URL a browser will accept', () {
      final Uri parsed = Uri.parse(Env.privacyPolicyUrl);
      expect(parsed.hasScheme, isTrue);
      expect(parsed.host, isNotEmpty);
      expect(parsed.path, '/legal/privacy');
    });
  });
}
