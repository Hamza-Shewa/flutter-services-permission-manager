import 'package:flutter/material.dart';

class LabeledFieldPage extends StatelessWidget {
  const LabeledFieldPage({super.key});

  @override
  Widget build(BuildContext context) {
    return LabeledField(onChanged: (value) {});
  }
}

/// The identifier comes from an optional parameter the scanner does not know as a contract.
class LabeledField extends StatelessWidget {
  const LabeledField({super.key, this.fieldKey, required this.onChanged});

  final String? fieldKey;
  final ValueChanged<String> onChanged;

  @override
  Widget build(BuildContext context) {
    return Semantics(
      identifier: fieldKey,
      child: TextField(onChanged: onChanged),
    );
  }
}
