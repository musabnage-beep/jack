import 'package:flutter_test/flutter_test.dart';
import 'package:jack_driver/core/api/api_exception.dart';
import 'package:jack_driver/state/async_value.dart';

void main() {
  const ApiException error = ApiException.network();

  test('idle is not loading - a screen that never asked shows no spinner', () {
    const AsyncValue<int> idle = AsyncValue<int>.idle();
    expect(idle.isBusy, isFalse);
    expect(idle.hasValue, isFalse);
    expect(idle.valueOrNull, isNull);
    expect(idle.errorOrNull, isNull);
  });

  test(
    'refreshing keeps the value on screen while the next one is in flight',
    () {
      const AsyncValue<int> refreshing = AsyncValue<int>.refreshing(7);
      expect(refreshing.isBusy, isTrue);
      expect(refreshing.hasValue, isTrue);
      expect(refreshing.valueOrNull, 7);
    },
  );

  test('failure carries the error and nothing else', () {
    const AsyncValue<int> failure = AsyncValue<int>.failure(error);
    expect(failure.errorOrNull, same(error));
    expect(failure.valueOrNull, isNull);
    expect(failure.isBusy, isFalse);
  });

  group('toBusy', () {
    test('data becomes refreshing, so the list does not blank', () {
      expect(
        const AsyncValue<int>.data(3).toBusy(),
        isA<AsyncRefreshing<int>>(),
      );
      expect(const AsyncValue<int>.data(3).toBusy().valueOrNull, 3);
    });

    test('a first read with nothing to keep becomes loading', () {
      expect(const AsyncValue<int>.idle().toBusy(), isA<AsyncLoading<int>>());
      expect(
        const AsyncValue<int>.failure(error).toBusy(),
        isA<AsyncLoading<int>>(),
      );
    });
  });

  test('the switch over the sealed type is exhaustive', () {
    String describe(AsyncValue<int> value) => switch (value) {
      AsyncIdle<int>() => 'idle',
      AsyncLoading<int>() => 'loading',
      AsyncData<int>() => 'data',
      AsyncRefreshing<int>() => 'refreshing',
      AsyncFailure<int>() => 'failure',
    };

    expect(describe(const AsyncValue<int>.idle()), 'idle');
    expect(describe(const AsyncValue<int>.loading()), 'loading');
    expect(describe(const AsyncValue<int>.data(1)), 'data');
    expect(describe(const AsyncValue<int>.refreshing(1)), 'refreshing');
    expect(describe(const AsyncValue<int>.failure(error)), 'failure');
  });
}
