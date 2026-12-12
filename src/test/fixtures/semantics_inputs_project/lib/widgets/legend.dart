import 'package:flutter/material.dart';

class Legend extends StatelessWidget {
  const Legend({super.key});

  @override
  Widget build(BuildContext context) {
    return _LegendChip(onTap: () {});
  }
}

class _LegendChip extends StatelessWidget {
  const _LegendChip({required this.onTap});

  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return InkWell(onTap: onTap, child: const Text('Legend'));
  }
}
