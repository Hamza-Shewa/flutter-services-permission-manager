import 'package:flutter/material.dart';

import 'optional_tap.dart';

/// A second file that uses the boxes, so that they are shared widgets with a summary of their own.
class MoreBoxesPage extends StatelessWidget {
  const MoreBoxesPage({super.key});

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        RoundedBox(onPressed: () {}, semanticsIdentifier: 'claims.more_boxes.open', child: const Text('open too')),
        Semantics(
          identifier: 'claims.more_boxes.info',
          child: InfoCard(showClose: true, onClose: () {}, child: const Text('closable too')),
        ),
        TapBox(onTap: () {}, semanticsIdentifier: 'claims.more_boxes.tap', child: const Text('tap')),
        Semantics(identifier: 'claims.more_boxes.flag', child: const FlagBox(tappable: true, child: Text('flag'))),
        TapField(semanticsIdentifier: 'claims.more_boxes.note', onTap: () {}),
      ],
    );
  }
}
