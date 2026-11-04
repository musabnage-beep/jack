/// The API's error envelope, and the vocabulary for reacting to it.
///
/// Mirrors `ApiErrorBody` and `ERROR_CODES` in `@jack/contracts`. The whole
/// point of the server sending a stable `code` is that this app never has to
/// pattern-match on prose: "is this worth retrying", "must I send them back to
/// the login screen", "which cart line is short" are all answered from the code
/// and the structured fields beside it, and they stay answered when the message
/// is retranslated.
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

  /// Self-deletion refused because a delivery is still in flight. Branched on
  /// rather than shown verbatim: it is the one deletion failure the customer can
  /// actually fix, and the fix needs naming.
  static const String accountHasOpenOrders = 'ACCOUNT_HAS_OPEN_ORDERS';

  static const String productUnavailable = 'PRODUCT_UNAVAILABLE';
  static const String productNotInBranch = 'PRODUCT_NOT_IN_BRANCH';
  static const String insufficientStock = 'INSUFFICIENT_STOCK';

  static const String cartEmpty = 'CART_EMPTY';
  static const String cartBranchMismatch = 'CART_BRANCH_MISMATCH';
  static const String priceChanged = 'PRICE_CHANGED';
  static const String minimumOrderNotMet = 'MINIMUM_ORDER_NOT_MET';
  static const String addressOutOfCoverage = 'ADDRESS_OUT_OF_COVERAGE';
  static const String branchClosed = 'BRANCH_CLOSED';

  static const String orderNotCancellable = 'ORDER_NOT_CANCELLABLE';
  static const String orderAlreadyTerminal = 'ORDER_ALREADY_TERMINAL';
  static const String illegalStatusTransition = 'ILLEGAL_STATUS_TRANSITION';

  static const String idempotencyKeyRequired = 'IDEMPOTENCY_KEY_REQUIRED';
  static const String idempotencyKeyConflict = 'IDEMPOTENCY_KEY_CONFLICT';
  static const String idempotentRequestInProgress =
      'IDEMPOTENT_REQUEST_IN_PROGRESS';
  static const String concurrentModification = 'CONCURRENT_MODIFICATION';

  static const String paymentFailed = 'PAYMENT_FAILED';
  static const String paymentMethodUnavailable = 'PAYMENT_METHOD_UNAVAILABLE';
  static const String paymentAlreadySettled = 'PAYMENT_ALREADY_SETTLED';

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
}

/// A cart line the server refused, from an `INSUFFICIENT_STOCK` envelope.
class StockShortfall {
  const StockShortfall({
    required this.productId,
    required this.requested,
    required this.available,
  });

  factory StockShortfall.fromJson(Map<String, Object?> json) => StockShortfall(
    productId: json['productId']! as String,
    requested: (json['requested']! as num).toInt(),
    available: (json['available']! as num).toInt(),
  );

  final String productId;
  final int requested;
  final int available;
}

/// Every failure this app can show a customer, server-sent or not.
class ApiException implements Exception {
  const ApiException({
    required this.statusCode,
    required this.code,
    required this.message,
    this.details = const <String, List<String>>{},
    this.items = const <StockShortfall>[],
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
       items = const <StockShortfall>[],
       requestId = null;

  /// A reply that was not the shape the contract promises. Treated as a bug
  /// rather than a user error, and never blamed on the customer's input.
  const ApiException.malformed([this.message = 'وصل رد غير متوقع من الخادم.'])
    : statusCode = 0,
      code = ErrorCodes.malformedResponse,
      details = const <String, List<String>>{},
      items = const <StockShortfall>[],
      requestId = null;

  factory ApiException.fromEnvelope(int statusCode, Map<String, Object?> body) {
    final Object? rawDetails = body['details'];
    final Object? rawItems = body['items'];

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
      items: rawItems is List<Object?>
          ? rawItems
                .whereType<Map<String, Object?>>()
                .map(StockShortfall.fromJson)
                .toList()
          : const <StockShortfall>[],
      requestId: body['requestId'] as String?,
    );
  }

  final int statusCode;
  final String code;
  final String message;

  /// Field-level messages keyed by dotted path, present for `VALIDATION_FAILED`.
  /// This is the house convention: 422 with `details` means a form can highlight
  /// the offending field; a 409 with a specific code means the request was
  /// well-formed and the state refused it.
  final Map<String, List<String>> details;

  /// Populated for `INSUFFICIENT_STOCK` so the cart can mark the exact lines.
  final List<StockShortfall> items;

  final String? requestId;

  bool get isRetryable => ErrorCodes.retryable.contains(code);
  bool get requiresReauth => ErrorCodes.requiresReauth.contains(code);
  bool get isNetwork => code == ErrorCodes.network;

  /// The first message for a field, for wiring straight into an input's error.
  String? fieldError(String path) {
    final List<String>? messages = details[path];
    return (messages == null || messages.isEmpty) ? null : messages.first;
  }

  @override
  String toString() => 'ApiException($statusCode $code): $message';
}
