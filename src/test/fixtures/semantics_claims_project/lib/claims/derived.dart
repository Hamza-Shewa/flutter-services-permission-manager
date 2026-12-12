import 'package:flutter/material.dart';

/// Adds the row's title to the identifier it is given, so rows built from one line stay apart.
class MenuRow extends StatelessWidget {
  const MenuRow({super.key, required this.title, required this.semanticsIdentifier});

  final String title;
  final String semanticsIdentifier;

  @override
  Widget build(BuildContext context) {
    return Semantics(
      identifier: '$semanticsIdentifier.$title',
      child: ListTile(title: Text(title), onTap: () {}),
    );
  }
}

/// Hands the identifier on as it is.
class PlainRow extends StatelessWidget {
  const PlainRow({super.key, required this.title, required this.semanticsIdentifier});

  final String title;
  final String semanticsIdentifier;

  @override
  Widget build(BuildContext context) {
    return Semantics(
      identifier: semanticsIdentifier,
      child: ListTile(title: Text(title), onTap: () {}),
    );
  }
}

/// One identifier parameter per button, and each button only when it has a handler.
class SplitButtons extends StatelessWidget {
  const SplitButtons({
    super.key,
    this.onPrimary,
    this.primarySemanticsIdentifier,
    this.onSecondary,
    this.secondarySemanticsIdentifier,
  });

  final VoidCallback? onPrimary;
  final String? primarySemanticsIdentifier;
  final VoidCallback? onSecondary;
  final String? secondarySemanticsIdentifier;

  @override
  Widget build(BuildContext context) {
    return Row(
      children: [
        if (onPrimary != null)
          Semantics(
            identifier: primarySemanticsIdentifier,
            child: FilledButton(onPressed: onPrimary, child: const Text('OK')),
          ),
        if (onSecondary != null)
          Semantics(
            identifier: secondarySemanticsIdentifier,
            child: OutlinedButton(onPressed: onSecondary, child: const Text('Cancel')),
          ),
      ],
    );
  }
}

class TabButton extends StatelessWidget {
  const TabButton({super.key, required this.tab});

  final String tab;

  @override
  Widget build(BuildContext context) {
    return Semantics(
      identifier: 'claims.tab.$tab',
      child: InkWell(onTap: () {}, child: Text(tab)),
    );
  }
}

/// Several controls, each a widget that identifies itself.
class TabStrip extends StatelessWidget {
  const TabStrip({super.key});

  @override
  Widget build(BuildContext context) {
    return const Row(children: [TabButton(tab: 'home'), TabButton(tab: 'cards')]);
  }
}
