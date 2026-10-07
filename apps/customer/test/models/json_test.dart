import 'package:flutter_test/flutter_test.dart';
import 'package:jack_customer/core/api/api_exception.dart';
import 'package:jack_customer/models/json.dart';

void main() {
  group('JsonReader', () {
    test('integer tolerates a whole number sent as a double', () {
      // Some serialisers emit `1999.0` for an integer column. Reading that with
      // `as int` throws; a price is not allowed to be that fragile.
      expect(<String, Object?>{'unitPrice': 1999}.integer('unitPrice'), 1999);
      expect(<String, Object?>{'unitPrice': 1999.0}.integer('unitPrice'), 1999);
    });

    test(
      'a missing or wrongly typed field is a contract breach, not a crash',
      () {
        final Map<String, Object?> json = <String, Object?>{'total': 'free'};
        expect(() => json.integer('total'), throwsA(isA<ApiException>()));
        expect(() => json.integer('absent'), throwsA(isA<ApiException>()));
        expect(() => json.str('total'), returnsNormally);
        expect(() => json.str('absent'), throwsA(isA<ApiException>()));
        expect(() => json.obj('absent'), throwsA(isA<ApiException>()));
      },
    );

    test('the OrNull readers answer null rather than throwing', () {
      const Map<String, Object?> json = <String, Object?>{
        'note': null,
        'label': 7,
      };
      expect(json.strOrNull('note'), isNull);
      expect(
        json.strOrNull('label'),
        isNull,
        reason: 'wrong type reads as absent',
      );
      expect(json.strOrNull('missing'), isNull);
      expect(json.integerOrNull('note'), isNull);
      expect(json.integerOr('missing', 1500), 1500);
      expect(json.objOrNull('missing'), isNull);
    });

    test('boolean falls back rather than guessing from a truthy value', () {
      const Map<String, Object?> json = <String, Object?>{'flag': 'true'};
      expect(json.boolean('flag'), isFalse);
      expect(json.boolean('flag', fallback: true), isTrue);
      expect(<String, Object?>{'flag': true}.boolean('flag'), isTrue);
    });

    test('dateTime insists on something parseable', () {
      const String iso = '2026-08-29T09:30:00.000Z';
      expect(
        <String, Object?>{'placedAt': iso}.dateTime('placedAt'),
        DateTime.parse(iso),
      );
      expect(
        () => <String, Object?>{'placedAt': 'yesterday'}.dateTime('placedAt'),
        throwsA(isA<ApiException>()),
      );
      expect(
        <String, Object?>{
          'deliveredAt': 'yesterday',
        }.dateTimeOrNull('deliveredAt'),
        isNull,
      );
    });

    test(
      'list raises on an element of the wrong shape instead of dropping it',
      () {
        // Silently skipping a malformed line would show the customer a cart that
        // is missing an item they added, with nothing anywhere saying so.
        String id(Map<String, Object?> element) => element.str('id');

        expect(
          <String, Object?>{
            'items': <Object?>[
              <String, Object?>{'id': 'a'},
              <String, Object?>{'id': 'b'},
            ],
          }.list<String>('items', id),
          <String>['a', 'b'],
        );
        expect(<String, Object?>{}.list<String>('items', id), isEmpty);
        expect(
          () => <String, Object?>{
            'items': <Object?>['a'],
          }.list<String>('items', id),
          throwsA(isA<ApiException>()),
        );
      },
    );

    test('strings keeps only the strings', () {
      expect(
        <String, Object?>{
          'tags': <Object?>['fresh', 7, null, 'halal'],
        }.strings('tags'),
        <String>['fresh', 'halal'],
      );
      expect(<String, Object?>{'tags': 'fresh'}.strings('tags'), isEmpty);
    });
  });

  group('top-level readers', () {
    test('asObject rejects a body that is not an object', () {
      expect(asObject(<String, Object?>{'id': 'x'}), <String, Object?>{
        'id': 'x',
      });
      expect(() => asObject(<Object?>[]), throwsA(isA<ApiException>()));
      expect(() => asObject(null), throwsA(isA<ApiException>()));
    });

    test('asList rejects a body that is not an array of objects', () {
      expect(
        asList<String>(<Object?>[
          <String, Object?>{'id': 'a'},
        ], (Map<String, Object?> json) => json.str('id')),
        <String>['a'],
      );
      expect(
        () => asList<String>(
          <String, Object?>{},
          (Map<String, Object?> json) => json.str('id'),
        ),
        throwsA(isA<ApiException>()),
      );
    });
  });
}
