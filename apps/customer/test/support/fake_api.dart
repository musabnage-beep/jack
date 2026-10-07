import 'dart:convert';

import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:jack_customer/core/api/api_client.dart';
import 'package:jack_customer/core/auth/token_store.dart';

/// One request the app made, as the fake server saw it.
class RecordedRequest {
  RecordedRequest(this.method, this.uri, this.headers, this.body);

  final String method;
  final Uri uri;

  /// Lower-cased by `package:http`, so a lookup needs no normalising here.
  final Map<String, String> headers;

  final Object? body;

  String get path => uri.path;
  String? query(String key) => uri.queryParameters[key];

  bool get isAuthenticated => headers.containsKey('authorization');

  @override
  String toString() => '$method $uri';
}

/// A real [ApiClient] over a scripted transport.
///
/// The controllers are exercised through the whole stack - request building,
/// status handling, envelope decoding - rather than against a hand-rolled fake
/// repository, because most of what can go wrong between a controller and the
/// server lives in exactly those layers.
class FakeApi {
  FakeApi() {
    client = ApiClient(
      tokens: TokenStore(),
      httpClient: MockClient((http.Request request) async {
        requests.add(
          RecordedRequest(
            request.method,
            request.url,
            Map<String, String>.of(request.headers),
            request.body.isEmpty ? null : jsonDecode(request.body) as Object?,
          ),
        );

        final _Reply? reply = _script.isEmpty ? null : _script.removeAt(0);
        if (reply == null) {
          throw StateError(
            'No scripted reply for ${request.method} '
            '${request.url.path}',
          );
        }
        if (reply.isNetworkFailure) {
          // What a dropped connection looks like to `package:http`, which the
          // client turns into ApiException.network.
          throw http.ClientException('Connection closed', request.url);
        }
        if (reply.status == 204) {
          return http.Response.bytes(<int>[], 204);
        }
        return http.Response.bytes(
          // Explicit UTF-8: the Arabic in these fixtures is multi-byte, and the
          // client decodes bodyBytes as UTF-8 regardless of the charset header.
          utf8.encode(jsonEncode(reply.body)),
          reply.status,
          headers: <String, String>{'content-type': 'application/json'},
        );
      }),
    );
  }

  late final ApiClient client;

  final List<RecordedRequest> requests = <RecordedRequest>[];
  final List<_Reply> _script = <_Reply>[];

  /// Queues the next reply. Replies are consumed in order, so a test states the
  /// exact conversation it expects rather than a map that could quietly serve
  /// the same answer to a call that should never have happened.
  void reply(Object? body, {int status = 200}) =>
      _script.add(_Reply(status, body));

  void replyError(
    int status,
    String code,
    String message, {
    Map<String, Object?>? details,
    List<Object?>? items,
  }) => _script.add(
    _Reply(status, <String, Object?>{
      'statusCode': status,
      'code': code,
      'message': message,
      'requestId': 'req_test',
      'timestamp': '2026-08-29T09:30:00.000Z',
      'details': ?details,
      'items': ?items,
    }),
  );

  /// The request never arrives. Distinct from any status code: there is no
  /// envelope, and retrying is reasonable.
  void replyNetworkFailure() =>
      _script.add(const _Reply(0, null, isNetworkFailure: true));

  bool get isDrained => _script.isEmpty;
}

class _Reply {
  const _Reply(this.status, this.body, {this.isNetworkFailure = false});

  final int status;
  final Object? body;
  final bool isNetworkFailure;
}
