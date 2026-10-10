import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../core/push/push_message.dart';
import '../state/push_controller.dart';
import '../theme/tokens.dart';

/// Shows a push that arrived while the driver was looking at the app.
///
/// This widget exists because of an asymmetry in how push works that is easy to
/// miss: the operating system draws a tray notification when the app is
/// backgrounded or terminated, and draws **nothing** when it is in the
/// foreground. Without something like this, the one case where the driver is
/// definitely holding the phone is the one case where they are told nothing.
///
/// A snack bar rather than a replica of a system notification, deliberately.
/// The driver is already in the app; a full-width card impersonating Android's
/// own chrome would be both a lie about where the message came from and, on an
/// order screen, something sitting over the button they are reaching for.
///
/// Mounted inside `MaterialApp`'s builder so it sits under the app's single
/// `ScaffoldMessenger` and above every route - a notification that only
/// appeared on the screens that remembered to listen for it would be, in
/// practice, a notification that appeared on none of them.
class PushNotice extends StatefulWidget {
  const PushNotice({required this.child, super.key});

  final Widget child;

  @override
  State<PushNotice> createState() => _PushNoticeState();
}

class _PushNoticeState extends State<PushNotice> {
  PushController? _push;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final PushController push = context.read<PushController>();
    if (push == _push) return;
    _push?.removeListener(_onChanged);
    _push = push..addListener(_onChanged);
  }

  @override
  void dispose() {
    _push?.removeListener(_onChanged);
    super.dispose();
  }

  void _onChanged() {
    final PushController? push = _push;
    final PushMessage? message = push?.banner;
    if (push == null || message == null) return;

    // Taken off the controller before anything is drawn, so that the rebuild
    // this causes cannot find the same message still waiting and show it twice.
    push.bannerShown();

    // After the frame, because a message can land mid-build - the controller
    // notifies from a stream callback - and `showSnackBar` during a build
    // throws.
    WidgetsBinding.instance.addPostFrameCallback((Duration _) {
      if (!mounted) return;
      _show(push, message);
    });
  }

  void _show(PushController push, PushMessage message) {
    final String? route = message.route;
    final String? title = message.title;
    final String? body = message.body;

    ScaffoldMessenger.of(context)
      ..clearSnackBars()
      ..showSnackBar(
        SnackBar(
          // Long enough to read two lines of Arabic while riding, short enough
          // that it is gone before the driver needs the button underneath it.
          duration: const Duration(seconds: 6),
          content: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            mainAxisSize: MainAxisSize.min,
            children: <Widget>[
              if (title != null && title.isNotEmpty)
                Text(
                  title,
                  style: const TextStyle(fontWeight: FontWeight.w700),
                ),
              if (body != null && body.isNotEmpty) ...<Widget>[
                if (title != null && title.isNotEmpty)
                  const SizedBox(height: Space.xs),
                Text(body),
              ],
            ],
          ),
          // No action when the message has nowhere to go. A button labelled
          // عرض that does nothing is worse than no button.
          action: route == null
              ? null
              : SnackBarAction(
                  label: 'عرض',
                  onPressed: () => push.follow(message),
                ),
        ),
      );
  }

  @override
  Widget build(BuildContext context) => widget.child;
}
