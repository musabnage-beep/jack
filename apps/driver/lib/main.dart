import 'package:flutter/material.dart';

import 'app/app.dart';

void main() {
  // The binding is initialised explicitly because the token store reads from
  // platform secure storage during `bootstrap`, which is dispatched from
  // `DriverApp.initState` before the first frame.
  WidgetsFlutterBinding.ensureInitialized();
  runApp(const DriverApp());
}
