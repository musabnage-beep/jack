import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:http/http.dart' as http;

import '../auth/token_store.dart';
import '../config/env.dart';
import 'api_exception.dart';

/// The single door to the API.
///
/// Three things happen here that must not be scattered across the app:
///
/// 1. **Token rotation is single-flight.** A cold start fires the profile, the
///    active orders and the heartbeat at once. If each of them noticed the
///    expired token and rotated independently, two of the three would present a
///    refresh token that the first had already consumed, and the server would
///    answer `REFRESH_TOKEN_REUSED` - which is a *theft* signal, so it revokes
///    the whole session. A driver would be signed out by their own app opening,
///    mid-shift, holding somebody's order. One in-flight refresh is shared by
///    every waiter.
///
/// 2. **Retry after a rotation happens once.** A second 401 means the new token
///    is not being accepted either; retrying again would only loop.
///
/// 3. **Errors are always [ApiException].** A socket failure and a 409 arrive at
///    the UI through the same door, so no screen has to catch two families.
class ApiClient {
  ApiClient({
    required TokenStore tokens,
    http.Client? httpClient,
    this.onSessionLost,
  }) : _tokens = tokens,
       _http = httpClient ?? http.Client();

  final TokenStore _tokens;
  final http.Client _http;

  /// Called when the session cannot be recovered and the driver must sign in
  /// again. The store has already been cleared by the time this runs.
  ///
  /// Assignable after construction because the object that wants to know is the
  /// session controller, which needs this client to exist before it can be
  /// built. Closing over a not-yet-constructed controller would be a cycle
  /// dressed up as a lambda.
  void Function()? onSessionLost;

  /// The in-flight rotation, shared by everyone who arrives while it runs.
  Future<StoredSession?>? _refreshing;

  StoredSession? _session;
  StoredSession? get session => _session;
  bool get isAuthenticated => _session != null;

  /// Loads a persisted session at launch. Does not validate it - the first real
  /// request will, and blocking the splash screen on a network round trip to
  /// find out is a worse first impression than an occasional redirect.
  Future<StoredSession?> restore() async {
    _session = await _tokens.read();
    return _session;
  }

  Future<void> adopt(StoredSession session) async {
    _session = session;
    await _tokens.write(session);
  }

  Future<void> forget() async {
    _session = null;
    _refreshing = null;
    await _tokens.clear();
  }

  /* ------------------------------- verbs -------------------------------- */

  Future<Object?> get(
    String path, {
    Map<String, String>? query,
    bool authenticated = true,
  }) => _send('GET', path, query: query, authenticated: authenticated);

  Future<Object?> post(
    String path, {
    Object? body,
    Map<String, String>? query,
    bool authenticated = true,
    String? idempotencyKey,
  }) => _send(
    'POST',
    path,
    body: body,
    query: query,
    authenticated: authenticated,
    idempotencyKey: idempotencyKey,
  );

  Future<Object?> patch(
    String path, {
    Object? body,
    Map<String, String>? query,
    bool authenticated = true,
  }) => _send(
    'PATCH',
    path,
    body: body,
    query: query,
    authenticated: authenticated,
  );

  /// DELETE with a body, which is unusual but correct here.
  ///
  /// `DELETE /notifications/devices` names the token to retire in the body
  /// rather than the path, because an FCM token is several hundred characters
  /// of base64url and belongs nowhere near a URL or a server access log. The
  /// `http` package's convenience `delete` cannot carry one, so this goes
  /// through `http.Request` like every other verb here.
  Future<Object?> delete(
    String path, {
    Object? body,
    Map<String, String>? query,
    bool authenticated = true,
  }) => _send(
    'DELETE',
    path,
    body: body,
    query: query,
    authenticated: authenticated,
  );

  void close() => _http.close();

  /* ------------------------------ plumbing ------------------------------ */

  Future<Object?> _send(
    String method,
    String path, {
    Object? body,
    Map<String, String>? query,
    bool authenticated = true,
    String? idempotencyKey,
    bool isRetry = false,
  }) async {
    if (authenticated) {
      // Rotate *before* spending a token we already know is stale, rather than
      // burning a round trip to be told so.
      final StoredSession? current = _session;
      if (current != null && current.isExpired) {
        await _rotate();
      }
    }

    final http.Response response;
    try {
      response = await _http
          .send(
            _request(method, path, body, query, authenticated, idempotencyKey),
          )
          .then(http.Response.fromStream)
          .timeout(Env.requestTimeout);
    } on SocketException {
      throw const ApiException.network();
    } on http.ClientException {
      throw const ApiException.network();
    } on TimeoutException {
      throw const ApiException.network(
        'استغرق الخادم وقتاً أطول من المتوقع. حاول مرة أخرى.',
      );
    }

    if (response.statusCode == 401 && authenticated && !isRetry) {
      final StoredSession? rotated = await _rotate();
      if (rotated != null) {
        return _send(
          method,
          path,
          body: body,
          query: query,
          authenticated: authenticated,
          idempotencyKey: idempotencyKey,
          isRetry: true,
        );
      }
    }

    return _decode(response);
  }

  http.Request _request(
    String method,
    String path,
    Object? body,
    Map<String, String>? query,
    bool authenticated,
    String? idempotencyKey,
  ) {
    final Uri uri = Uri.parse(
      '${Env.apiUrl}$path',
    ).replace(queryParameters: (query == null || query.isEmpty) ? null : query);

    final http.Request request = http.Request(method, uri)
      ..headers.addAll(<String, String>{
        'accept': 'application/json',
        'x-client': Env.clientName,
        if (body != null) 'content-type': 'application/json',
        'Idempotency-Key': ?idempotencyKey,
        if (authenticated && _session != null)
          'authorization': 'Bearer ${_session!.accessToken}',
      });

    if (body != null) request.body = jsonEncode(body);
    return request;
  }

  Object? _decode(http.Response response) {
    // 204, and any empty body, carry no JSON to parse.
    if (response.statusCode == 204 || response.bodyBytes.isEmpty) {
      if (response.statusCode >= 400) {
        throw ApiException(
          statusCode: response.statusCode,
          code: ErrorCodes.internalError,
          message: 'حدث خطأ غير متوقع.',
        );
      }
      return null;
    }

    final Object? parsed;
    try {
      // Explicit UTF-8: Arabic messages arrive as multi-byte sequences and
      // `response.body` guesses latin-1 when the charset is not spelled out.
      parsed = jsonDecode(utf8.decode(response.bodyBytes));
    } on FormatException {
      throw const ApiException.malformed();
    }

    if (response.statusCode >= 400) {
      throw parsed is Map<String, Object?>
          ? ApiException.fromEnvelope(response.statusCode, parsed)
          : const ApiException.malformed();
    }

    return parsed;
  }

  /// One rotation at a time, shared by every caller that arrives while it runs.
  Future<StoredSession?> _rotate() {
    return _refreshing ??= _performRotation().whenComplete(() {
      _refreshing = null;
    });
  }

  Future<StoredSession?> _performRotation() async {
    final StoredSession? current = _session;
    if (current == null) return null;

    final http.Response response;
    try {
      response = await _http
          .post(
            Uri.parse('${Env.apiUrl}/auth/refresh'),
            headers: <String, String>{
              'content-type': 'application/json',
              'accept': 'application/json',
              'x-client': Env.clientName,
            },
            body: jsonEncode(<String, String>{
              'refreshToken': current.refreshToken,
            }),
          )
          .timeout(Env.requestTimeout);
    } on Object {
      // The network is down, not the session. This is the single most important
      // line in the driver app: a basement car park, a lift, a dead spot on the
      // ring road must not end a shift or sign anybody out. Keeping the tokens
      // means the driver is still working when the signal comes back.
      return null;
    }

    if (response.statusCode >= 400) {
      // The server has actually rejected the credential. This one is final.
      await forget();
      onSessionLost?.call();
      return null;
    }

    final Object? parsed = jsonDecode(utf8.decode(response.bodyBytes));
    if (parsed is! Map<String, Object?>) return null;
    final Object? tokens = parsed['tokens'];
    if (tokens is! Map<String, Object?>) return null;

    final String? accessToken = tokens['accessToken'] as String?;
    final String? refreshToken = tokens['refreshToken'] as String?;
    if (accessToken == null || refreshToken == null) return null;

    final StoredSession rotated = StoredSession.issued(
      accessToken: accessToken,
      refreshToken: refreshToken,
      expiresIn: (tokens['expiresIn'] as num?)?.toInt() ?? 900,
    );
    await adopt(rotated);
    return rotated;
  }
}
