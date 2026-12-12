import 'package:flutter/material.dart';

/// Two controls, and an identifier parameter that names the first: the second derives its own from it.
class SearchField extends StatelessWidget {
  const SearchField({super.key, required this.semanticsIdentifier, required this.onClear});

  final String semanticsIdentifier;
  final VoidCallback onClear;

  @override
  Widget build(BuildContext context) {
    return Row(children: [
      Expanded(child: Semantics(identifier: semanticsIdentifier, child: const TextField())),
      IconButton(onPressed: onClear, icon: const Icon(Icons.clear)),
    ]);
  }
}
