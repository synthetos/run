// Standalone Dart 3 smoke test. No packages or changes to repository gates.
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';
import 'codec.dart';

Uint8List bytes(String hex) => Uint8List.fromList([
  for (var i = 0; i < hex.length; i += 2)
    int.parse(hex.substring(i, i + 2), radix: 16),
]);

void main() {
  final path = Platform.script.resolve('../../../packages/pendant-wire/test/fixtures/pendant-v2.json');
  final data = jsonDecode(File.fromUri(path).readAsStringSync()) as Map;
  final valid = data['valid'] as List;
  final invalid = data['invalid'] as List;
  for (final v in valid) {
    final input = bytes(v['hex']);
    final decoded = decode(v['from'], input);
    final encoded = encode(v['from'], v['value']);
    if (jsonEncode(decoded) != jsonEncode(v['value']) ||
        jsonEncode(encoded) != jsonEncode(input)) {
      throw StateError('Golden vector mismatch');
    }
    for (int index = 0; index < input.length; index++) {
      for (int bit = 1; bit <= 128; bit <<= 1) {
        final copy = Uint8List.fromList(input);
        copy[index] ^= bit;
        final value = decode(v['from'], copy);
        if (value != null && jsonEncode(encode(v['from'], value)) != jsonEncode(copy)) {
          throw StateError('Noncanonical mutation');
        }
      }
    }
  }
  for (final v in invalid) {
    if (decode(v['from'], bytes(v['hex'])) != null) {
      throw StateError('Negative vector accepted');
    }
  }
  print('${valid.length} valid, ${invalid.length} invalid vectors passed');
}
