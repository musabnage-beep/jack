import 'package:flutter/foundation.dart';

import '../core/api/api_exception.dart';
import '../data/address_repository.dart';
import '../models/address.dart';
import 'async_value.dart';

/// The customer's saved delivery addresses.
///
/// Every write refetches nothing: the API returns the affected address and the
/// list is patched from that reply. Re-listing after each edit would be a second
/// round trip to learn what the first one already said.
///
/// The exception is [setDefault], which changes *two* rows - the new default and
/// the old one - and so does reload. Patching only the row we were told about
/// would leave two addresses both claiming to be the default.
class AddressController extends ChangeNotifier {
  AddressController(this._repository);

  final AddressRepository _repository;

  AsyncValue<List<Address>> _addresses = const AsyncValue<List<Address>>.idle();

  AsyncValue<List<Address>> get addresses => _addresses;

  List<Address> get value => _addresses.valueOrNull ?? <Address>[];

  /// The one checkout should start on. The explicit default if there is one,
  /// otherwise the most recently added - which is very often the one the
  /// customer just created in order to check out.
  Address? get preferred {
    final List<Address> list = value;
    if (list.isEmpty) return null;
    for (final Address address in list) {
      if (address.isDefault) return address;
    }
    return list.first;
  }

  Future<void> load({bool force = false}) async {
    if (!force && _addresses.hasValue) return;

    _addresses = _addresses.toBusy();
    notifyListeners();
    try {
      _addresses = AsyncValue<List<Address>>.data(await _repository.list());
    } on ApiException catch (error) {
      _addresses = AsyncValue<List<Address>>.failure(error);
    }
    notifyListeners();
  }

  /// Throws [ApiException] so the form can put a 422's `details` on its fields.
  /// Swallowing it here would leave the screen with a failed save and no idea
  /// which box was wrong.
  Future<Address> create(AddressDraft draft) async {
    final Address created = await _repository.create(draft);
    _addresses = AsyncValue<List<Address>>.data(<Address>[created, ...value]);
    notifyListeners();
    return created;
  }

  Future<Address> update(String id, AddressDraft draft) async {
    final Address updated = await _repository.update(id, draft);
    _addresses = AsyncValue<List<Address>>.data(<Address>[
      for (final Address address in value)
        if (address.id == id) updated else address,
    ]);
    notifyListeners();
    return updated;
  }

  Future<void> setDefault(String id) async {
    await _repository.setDefault(id);
    await load(force: true);
  }

  Future<void> remove(String id) async {
    await _repository.remove(id);
    _addresses = AsyncValue<List<Address>>.data(<Address>[
      for (final Address address in value)
        if (address.id != id) address,
    ]);
    notifyListeners();
  }
}
