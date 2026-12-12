import 'package:flutter/material.dart';

class Rows extends StatelessWidget {
  const Rows({super.key, required this.ids});

  final List<String> ids;

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        for (final id in ids) _Row(id: id, onTap: () {}),
      ],
    );
  }
}

class _Row extends StatelessWidget {
  const _Row({required this.id, required this.onTap});

  final String id;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return Semantics(
      identifier: 'rows.item.$id',
      child: InkWell(onTap: onTap, child: Text(id)),
    );
  }
}
