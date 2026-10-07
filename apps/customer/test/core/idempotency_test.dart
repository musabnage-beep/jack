import 'package:flutter_test/flutter_test.dart';
import 'package:jack_customer/core/idempotency.dart';

void main() {
  test('is a well-formed version 4 UUID', () {
    final RegExp uuid4 = RegExp(
      r'^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$',
    );
    for (int i = 0; i < 100; i++) {
      expect(uuid4.hasMatch(newIdempotencyKey()), isTrue);
    }
  });

  test('does not repeat', () {
    // A collision would make the server replay someone else's order response.
    final Set<String> keys = <String>{
      for (int i = 0; i < 2000; i++) newIdempotencyKey(),
    };
    expect(keys.length, 2000);
  });
}
