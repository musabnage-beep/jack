import 'package:flutter/material.dart';

import '../theme/colors.dart';
import '../theme/tokens.dart';

/// Shown only while the stored session is being restored and confirmed.
///
/// Deliberately wordless. It is on screen for a few hundred milliseconds and
/// anything written here would be read as a message rather than as a wait.
class SplashScreen extends StatelessWidget {
  const SplashScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final JackColors c = context.colors;
    return Scaffold(
      backgroundColor: c.background,
      body: Center(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: <Widget>[
            Text('جاك', style: Theme.of(context).textTheme.displayMedium),
            const SizedBox(height: Space.xl2),
            const SizedBox(
              width: 24,
              height: 24,
              child: CircularProgressIndicator(strokeWidth: 2.5),
            ),
          ],
        ),
      ),
    );
  }
}
