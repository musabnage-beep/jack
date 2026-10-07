import 'package:flutter_test/flutter_test.dart';
import 'package:jack_customer/core/api/api_exception.dart';
import 'package:jack_customer/state/async_value.dart';

void main() {
  const ApiException error = ApiException(
    statusCode: 409,
    code: ErrorCodes.branchClosed,
    message: 'الفرع مغلق حالياً',
  );

  group('valueOrNull', () {
    test('is the value while data is held, including during a refresh', () {
      expect(const AsyncData<int>(7).valueOrNull, 7);
      expect(const AsyncRefreshing<int>(7).valueOrNull, 7);
    });

    test('is null before anything has arrived and after a failure', () {
      expect(const AsyncIdle<int>().valueOrNull, isNull);
      expect(const AsyncLoading<int>().valueOrNull, isNull);
      expect(const AsyncFailure<int>(error).valueOrNull, isNull);
    });
  });

  group('the states stay mutually exclusive', () {
    test('a failure holds an error and no value', () {
      const AsyncValue<int> failed = AsyncValue<int>.failure(error);
      expect(failed.errorOrNull, error);
      expect(failed.hasValue, isFalse);
      expect(failed.isBusy, isFalse);
    });

    test('data holds a value and no error', () {
      const AsyncValue<int> loaded = AsyncValue<int>.data(7);
      expect(loaded.errorOrNull, isNull);
      expect(loaded.hasValue, isTrue);
      expect(loaded.isBusy, isFalse);
    });

    test('only loading and refreshing are busy', () {
      expect(const AsyncIdle<int>().isBusy, isFalse);
      expect(const AsyncLoading<int>().isBusy, isTrue);
      expect(const AsyncRefreshing<int>(7).isBusy, isTrue);
      expect(const AsyncData<int>(7).isBusy, isFalse);
      expect(const AsyncFailure<int>(error).isBusy, isFalse);
    });

    test(
      'idle is not loading: a screen that has not asked shows no spinner',
      () {
        const AsyncValue<int> idle = AsyncValue<int>.idle();
        expect(idle.isBusy, isFalse);
        expect(idle.hasValue, isFalse);
        expect(idle.errorOrNull, isNull);
      },
    );
  });

  group('toBusy', () {
    test('carries the previous value so a refresh never blanks the screen', () {
      final AsyncValue<int> busy = const AsyncValue<int>.data(7).toBusy();
      expect(busy, isA<AsyncRefreshing<int>>());
      expect(busy.valueOrNull, 7);
      expect(busy.isBusy, isTrue);
    });

    test('keeps refreshing when a second refresh starts', () {
      final AsyncValue<int> again = const AsyncRefreshing<int>(7).toBusy();
      expect(again, isA<AsyncRefreshing<int>>());
      expect(again.valueOrNull, 7);
    });

    test('is a plain load when there is nothing to keep on screen', () {
      expect(const AsyncIdle<int>().toBusy(), isA<AsyncLoading<int>>());
      expect(const AsyncLoading<int>().toBusy(), isA<AsyncLoading<int>>());
      // A retry after a failure has no stale value to preserve.
      expect(const AsyncFailure<int>(error).toBusy(), isA<AsyncLoading<int>>());
    });

    test('drops the previous error, so no banner survives a retry', () {
      expect(const AsyncFailure<int>(error).toBusy().errorOrNull, isNull);
    });
  });

  test('the switch over the sealed type is exhaustive without a default', () {
    String describe(AsyncValue<int> value) => switch (value) {
      AsyncIdle<int>() => 'idle',
      AsyncLoading<int>() => 'loading',
      AsyncData<int>(value: final int v) => 'data:$v',
      AsyncRefreshing<int>(value: final int v) => 'refreshing:$v',
      AsyncFailure<int>(error: final ApiException e) => 'failure:${e.code}',
    };

    expect(describe(const AsyncValue<int>.idle()), 'idle');
    expect(describe(const AsyncValue<int>.loading()), 'loading');
    expect(describe(const AsyncValue<int>.data(7)), 'data:7');
    expect(describe(const AsyncValue<int>.refreshing(7)), 'refreshing:7');
    expect(
      describe(const AsyncValue<int>.failure(error)),
      'failure:${ErrorCodes.branchClosed}',
    );
  });
}
