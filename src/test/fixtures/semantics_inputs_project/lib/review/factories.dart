import 'package:flutter/material.dart';

class AppButtons {
  const AppButtons._();

  static Widget primary({required VoidCallback onPressed, required String text}) {
    return ElevatedButton(onPressed: onPressed, child: Text(text));
  }
}

class Shortcut {
  const Shortcut.named({required this.onTap});

  final VoidCallback onTap;
}

class FactoriesPage extends StatelessWidget {
  const FactoriesPage({super.key});

  List<Shortcut> shortcuts() => [Shortcut.named(onTap: () {})];

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        AppButtons.primary(onPressed: () {}, text: 'One'),
        AppButtons.primary(onPressed: () {}, text: 'Two'),
      ],
    );
  }
}
