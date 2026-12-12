import 'package:flutter/material.dart';

import 'derived.dart';

class MenuPage extends StatelessWidget {
  const MenuPage({super.key, required this.names});

  final List<String> names;

  @override
  Widget build(BuildContext context) {
    return Stack(
      children: [
        Positioned.fill(
          child: GestureDetector(
            behavior: HitTestBehavior.translucent,
            onTap: () => Navigator.of(context).pop(),
          ),
        ),
        // No child, but identified and with a real action: a control.
        Semantics(
          identifier: 'claims.menu.filter',
          child: GestureDetector(onTap: () => showAboutDialog(context: context)),
        ),
        Column(
          children: [
            ...names.map((name) => MenuRow(title: name, semanticsIdentifier: 'claims.menu.row')),
            ...names.map((name) => PlainRow(title: name, semanticsIdentifier: 'claims.menu.plain')),
            SplitButtons(onSecondary: () {}, secondarySemanticsIdentifier: 'claims.menu.cancel'),
            const TabStrip(),
          ],
        ),
      ],
    );
  }
}

class OtherMenuPage extends StatelessWidget {
  const OtherMenuPage({super.key});

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        SplitButtons(
          onPrimary: () {},
          primarySemanticsIdentifier: 'claims.other.ok',
          onSecondary: () {},
          secondarySemanticsIdentifier: 'claims.other.cancel',
        ),
        const SplitButtons(),
        const TabStrip(),
      ],
    );
  }
}
