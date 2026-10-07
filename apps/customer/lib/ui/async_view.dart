import 'package:flutter/material.dart';

import '../state/async_value.dart';
import 'state_views.dart';

/// Renders an [AsyncValue] so no screen has to spell out loading, empty, error
/// and retry for itself.
///
/// A refresh keeps the previous content on screen rather than replacing it with
/// a spinner: the list is still true until the new one arrives, and blanking it
/// makes a pull-to-refresh feel like a page reload.
///
/// [isEmpty] is a callback rather than a check on `List.isEmpty` because "empty"
/// is a decision the screen owns - a cart with a row but no items is empty, a
/// paginated page with zero items on page 3 is not.
class AsyncView<T> extends StatelessWidget {
  const AsyncView({
    required this.value,
    required this.builder,
    super.key,
    this.onRetry,
    this.isEmpty,
    this.empty,
    this.loading,
  });

  final AsyncValue<T> value;
  final Widget Function(BuildContext context, T value) builder;
  final Future<void> Function()? onRetry;
  final bool Function(T value)? isEmpty;
  final Widget? empty;
  final Widget? loading;

  @override
  Widget build(BuildContext context) {
    switch (value) {
      case AsyncIdle<T>():
      case AsyncLoading<T>():
        return loading ?? const AppLoadingView();

      case AsyncFailure<T>(:final error):
        return AppErrorView(error: error, onRetry: onRetry);

      case AsyncData<T>(value: final T data):
      case AsyncRefreshing<T>(value: final T data):
        final bool blank = isEmpty?.call(data) ?? false;
        if (blank) {
          return empty ?? const AppEmptyView(title: 'لا يوجد شيء هنا بعد');
        }
        return builder(context, data);
    }
  }
}
