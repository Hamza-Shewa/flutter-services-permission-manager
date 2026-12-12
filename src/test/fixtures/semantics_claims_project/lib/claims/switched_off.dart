import 'package:flutter/material.dart';

/// Fields that only show a value. A test reads the value by the identifier, so a named one stays listed.
class ReadOnlyDetails extends StatelessWidget {
  const ReadOnlyDetails({super.key});

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        Semantics(
          identifier: 'claims.read_only.account',
          child: const TextField(enabled: false, maxLines: 1),
        ),
        Semantics(
          identifier: 'claims.read_only.iban',
          child: MobileTextField(hintText: 'IBAN', enabled: false, onChanged: (_) {}),
        ),
        MobileTextField(hintText: 'Branch', enabled: false, semanticsIdentifier: 'claims.read_only.branch', onChanged: (_) {}),
        // A label is no identifier, and nothing at all is nothing.
        Semantics(label: 'Owner', child: const TextField(enabled: false, maxLines: 2)),
        const TextField(enabled: false, maxLines: 3),
        // The identifier belongs to the button; the field beside it stays out.
        Semantics(
          identifier: 'claims.read_only.copy',
          child: Row(
            children: [
              const Expanded(child: TextField(enabled: false, maxLines: 4)),
              IconButton(onPressed: () {}, icon: const Icon(Icons.copy)),
            ],
          ),
        ),
      ],
    );
  }
}
