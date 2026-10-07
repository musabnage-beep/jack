import '../core/api/api_exception.dart';

/// The five states every remote read can be in, as one closed type.
///
/// Screens that track `isLoading`, `error` and `data` as three separate fields
/// eventually render two of them at once - a spinner over a stale list, or an
/// error banner above the data that loaded fine on the retry. A sealed class
/// makes those combinations unrepresentable, and Dart's exhaustive `switch`
/// means a new state cannot be forgotten at a call site.
///
/// [AsyncRefreshing] exists because a poll must not blank the screen: it carries
/// the previous value while the new one is in flight. On a driver's phone this
/// is not cosmetic - the orders list refreshes itself every thirty seconds, and
/// an address that flickered away each time would be unusable.
sealed class AsyncValue<T> {
  const AsyncValue();

  const factory AsyncValue.idle() = AsyncIdle<T>;
  const factory AsyncValue.loading() = AsyncLoading<T>;
  const factory AsyncValue.data(T value) = AsyncData<T>;
  const factory AsyncValue.refreshing(T value) = AsyncRefreshing<T>;
  const factory AsyncValue.failure(ApiException error) = AsyncFailure<T>;

  /// The value if one has ever arrived, including while a refresh is running.
  T? get valueOrNull => switch (this) {
    AsyncData<T>(:final T value) => value,
    AsyncRefreshing<T>(:final T value) => value,
    _ => null,
  };

  ApiException? get errorOrNull =>
      this is AsyncFailure<T> ? (this as AsyncFailure<T>).error : null;

  bool get isBusy => this is AsyncLoading<T> || this is AsyncRefreshing<T>;
  bool get hasValue => valueOrNull != null;

  /// Starts a reload without discarding what is already on screen.
  AsyncValue<T> toBusy() {
    final T? current = valueOrNull;
    return current == null ? AsyncLoading<T>() : AsyncRefreshing<T>(current);
  }
}

/// Nothing has been asked for yet. Distinct from loading: a screen that has not
/// started its first fetch should not show a spinner it will never resolve.
final class AsyncIdle<T> extends AsyncValue<T> {
  const AsyncIdle();
}

final class AsyncLoading<T> extends AsyncValue<T> {
  const AsyncLoading();
}

final class AsyncData<T> extends AsyncValue<T> {
  const AsyncData(this.value);

  final T value;
}

final class AsyncRefreshing<T> extends AsyncValue<T> {
  const AsyncRefreshing(this.value);

  final T value;
}

final class AsyncFailure<T> extends AsyncValue<T> {
  const AsyncFailure(this.error);

  final ApiException error;
}
