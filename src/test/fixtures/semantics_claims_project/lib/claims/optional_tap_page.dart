import 'package:flutter/material.dart';

import 'optional_tap.dart';

class BoxesPage extends StatelessWidget {
  const BoxesPage({super.key});

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        const RoundedBox(child: Text('passive')),
        RoundedBox(onPressed: () {}, semanticsIdentifier: 'claims.boxes.open', child: const Text('open')),
        RoundedBox(onPressed: () {}, child: const Text('untagged')),
        const ClippedBox(child: Text('clip')),
        const InfoCard(child: Text('info')),
        Semantics(identifier: 'claims.boxes.flag', child: const FlagBox(tappable: true, child: Text('flag'))),
        const FlagBox(tappable: false, child: Text('plain')),
        InfoCard(showClose: true, onClose: () {}, child: const Text('closable')),
        const TapBox(onTap: null, child: Text('never')),
        const TapField(semanticsIdentifier: 'claims.boxes.note'),
      ],
    );
  }
}
