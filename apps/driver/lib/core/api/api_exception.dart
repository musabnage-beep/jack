/// The API's error envelope, and the vocabulary for reacting to it.
///
/// Mirrors `ApiErrorBody` and `ERROR_CODES` in `@jack/contracts`. The whole
/// point of the server sending a stable `code` is that this app never has to
/// pattern-match on prose: "is this worth retrying", "must I send them back to
/// the login screen", "was this refused because they are carrying an order" are
/// all answered from the code, and they stay answered when the message is
/// retranslated.
library;

/// Codes this app actually branches on.
///
/// Not the full server list - only what changes behaviour here. The rest arrive
/// as strings in [ApiException.code] and are shown with their message.
abstract final class ErrorCodes {
  static const String tokenExpired = 'TOKEN_EXPIRED';
  static const String tokenInvalid = 'TOKEN_INVALID';
  static const String refreshTokenReused = 'REFRESH_TOKEN_REUSED';
  static const String accountSuspended = 'ACCOUNT_SUSPENDED';
  static const String forbidden = 'FORBIDDEN';

  static const String otpInvalid = 'OTP_INVALID';
  static const String otpExpired = 'OTP_EXPIRED';
  static const String otpTooManyAttempts = 'OTP_TOO_MANY_ATTEMPTS';

  static const String validationFailed = 'VALIDATION_FAILED';
  static const String notFound = 'NOT_FOUND';

  /// The number signed in, but no active courier record is attached to it.
  ///
  /// This is the refusal a driver sees when an administrator has not enabled
  /// their login, or has retired the account. It is not a bad password and it is
  /// not a bug - the only route forward is the branch, so the app says so
  /// instead of offering a retry.
  static const String driverProfileRequired = 'DRIVER_PROFILE_REQUIRED';

  /// Going off shift while carrying an order. Refused on purpose.
  static const String driverOnActiveDelivery = 'DRIVER_ON_ACTIVE_DELIVERY';

  static const String orderAlreadyTerminal = 'ORDER_ALREADY_TERMINAL';
  static const String illegalStatusTransition = 'ILLEGAL_STATUS_TRANSITION';

  static const String idempotencyKeyConflict = 'IDEMPOTENCY_KEY_CONFLICT';
  static const String idempotentRequestInProgress =
      'IDEMPOTENT_REQUEST_IN_PROGRESS';
  static const String concurrentModification = 'CONCURRENT_MODIFICATION';

  static const String rateLimitExceeded = 'RATE_LIMIT_EXCEEDED';
  static const String upstreamUnavailable = 'UPSTREAM_UNAVAILABLE';
  static const String internalError = 'INTERNAL_ERROR';

  /// Not from the server. The request never arrived.
  static const String network = 'NETWORK_UNAVAILABLE';

  /// Not from the server. A reply arrived that was not the shape promised.
  static const String malformedResponse = 'MALFORMED_RESPONSE';

  static const Set<String> retryable = <String>{
    upstreamUnavailable,
    internalError,
    idempotentRequestInProgress,
    concurrentModification,
    network,
  };

  static const Set<String> requiresReauth = <String>{
    tokenExpired,
    tokenInvalid,
    refreshTokenReused,
  };

  /// Refusals the branch has to resolve. Retrying cannot help, and offering a
  /// retry button would be the app pretending the driver did something wrong.
  static const Set<String> requiresBranch = <String>{
    driverProfileRequired,
    accountSuspended,
  };
}

/// Every failure this app can show a driver, server-sent or not.
class ApiException implements Exception {
  const ApiException({
    required this.statusCode,
    required this.code,
    required this.message,
    this.details = const <String, List<String>>{},
    this.requestId,
  });

  /// A request that never completed. There is no envelope because there is no
  /// reply - the distinction matters, because retrying is reasonable here and
  /// usually is not for a 4xx.
  const ApiException.network([
    this.message = 'تعذر الاتصال بالخادم. تحقق من اتصالك بالإنترنت.',
  ]) : statusCode = 0,
       code = ErrorCodes.network,
       details = const <String, List<String>>{},
       requestId = null;

  /// A reply that was not the shape the contract promises. Treated as a bug
  /// rather than a user error, and never blamed on the driver's input.
  const ApiException.malformed([this.message = 'وصل رد غير متوقع من الخادم.'])
    : statusCode = 0,
      code = ErrorCodes.malformedResponse,
      details = const <String, List<String>>{},
      requestId = null;

  factory ApiException.fromEnvelope(int statusCode, Map<String, Object?> body) {
    final Object? rawDetails = body['details'];

    return ApiException(
      // The envelope carries its own status; the transport's is the fallback.
      statusCode: (body['statusCode'] as num?)?.toInt() ?? statusCode,
      code: body['code'] as String? ?? ErrorCodes.internalError,
      message: body['message'] as String? ?? 'حدث خطأ غير متوقع.',
      details: rawDetails is Map<String, Object?>
          ? rawDetails.map(
              (String key, Object? value) => MapEntry<String, List<String>>(
                key,
                value is List<Object?>
                    ? value.map((Object? each) => '$each').toList()
                    : <String>['$value'],
              ),
            )
          : const <String, List<String>>{},
      requestId: body['requestId'] as String?,
    );
  }

  final int statusCode;
  final String code;
  final String message;

  /// Field-level messages keyed by dotted path, present for `VALIDATION_FAILED`.
  final Map<String, List<String>> details;

  final String? requestId;

  bool get isRetryable => ErrorCodes.retryable.contains(code);
  bool get requiresReauth => ErrorCodes.requiresReauth.contains(code);
  bool get requiresBranch => ErrorCodes.requiresBranch.contains(code);
  bool get isNetwork => code == ErrorCodes.network;

  /// The first message for a field, for wiring straight into an input's error.
  String? fieldError(String path) {
    final List<String>? messages = details[path];
    return (messages == null || messages.isEmpty) ? null : messages.first;
  }

  @override
  String toString() => 'ApiException($statusCode $code): $message';
}
