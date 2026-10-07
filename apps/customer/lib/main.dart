import 'package:flutter/material.dart';
import 'package:intl/date_symbol_data_local.dart';

import 'app/app.dart';
import 'app/dependencies.dart';

Future<void> main() async {
  // Preferences are read from a platform channel, which needs the bindings up
  // before `runApp` rather than after it.
  WidgetsFlutterBinding.ensureInitialized();

  // `DateFormat(..., 'ar')` throws until this has run. GlobalMaterialLocalizations
  // happens to call it too, so the app works without this line - but only as a
  // side effect of a delegate loading first, and anything that formats a date
  // outside the widget tree would then throw. Stating it here is the difference
  // between a guarantee and a coincidence.
  await initializeDateFormatting('ar');

  // Constructing dependencies opens local storage; it does not touch the
  // network. The network work is `bootstrap`, which the app starts behind the
  // splash screen so the first frame is not waiting on a round trip.
  final Dependencies dependencies = await Dependencies.create();

  runApp(JackApp(dependencies: dependencies));
}
