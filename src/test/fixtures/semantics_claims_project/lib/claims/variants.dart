import 'package:flutter/material.dart';

/// Two builds of one control: both hand on the same identifier parameter.
class VariantButton extends StatelessWidget {
  const VariantButton({super.key, required this.semanticsIdentifier, required this.onPressed, this.filled = true});

  final String semanticsIdentifier;
  final VoidCallback onPressed;
  final bool filled;

  @override
  Widget build(BuildContext context) {
    if (filled) {
      return Semantics(
        identifier: semanticsIdentifier,
        child: FilledButton(onPressed: onPressed, child: const Text('Go')),
      );
    }
    return Semantics(
      identifier: semanticsIdentifier,
      child: OutlinedButton(onPressed: onPressed, child: const Text('Go')),
    );
  }
}

class VariantsPage extends StatelessWidget {
  const VariantsPage({super.key});

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        VariantButton(semanticsIdentifier: 'claims.variants.filled', onPressed: () {}),
        VariantButton(semanticsIdentifier: 'claims.variants.outlined', onPressed: () {}, filled: false),
      ],
    );
  }
}
