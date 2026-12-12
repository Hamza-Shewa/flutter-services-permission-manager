import 'package:flutter/material.dart';

class HalfCovered extends StatelessWidget {
  const HalfCovered({super.key});

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        Semantics(identifier: 'half.first', child: _Tile(onTap: () {})),
        _Tile(onTap: () {}),
      ],
    );
  }
}

class _Tile extends StatelessWidget {
  const _Tile({required this.onTap});

  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return InkWell(onTap: onTap, child: const Text('Tile'));
  }
}
