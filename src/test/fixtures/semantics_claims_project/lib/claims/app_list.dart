import 'package:flutter/material.dart';

/// The project's own list. A package ships a class with the same name.
class AppList extends StatelessWidget {
  const AppList({super.key, required this.semanticsIdentifierPrefix});

  final String semanticsIdentifierPrefix;

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        Semantics(
          identifier: '$semanticsIdentifierPrefix.retry',
          child: TextButton(onPressed: () {}, child: const Text('Retry')),
        ),
        Semantics(
          identifier: '$semanticsIdentifierPrefix.more',
          child: TextButton(onPressed: () {}, child: const Text('More')),
        ),
      ],
    );
  }
}
