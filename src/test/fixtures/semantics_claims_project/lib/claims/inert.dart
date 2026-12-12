import 'package:flutter/material.dart';

class InertPage extends StatelessWidget {
  const InertPage({super.key});

  @override
  Widget build(BuildContext context) {
    return GestureDetector(
      onTap: () => FocusScope.of(context).unfocus(),
      child: Column(
        children: [
          const ListTile(title: Text('Balance'), trailing: Text('10')),
          ListTile(title: const Text('Open'), onTap: () => Navigator.of(context).pop()),
          const TextField(enabled: false),
          MobileTextField(enabled: false, hintText: 'IBAN', onChanged: (_) {}),
          IgnorePointer(child: Switch(value: true, onChanged: (_) {})),
          AbsorbPointer(absorbing: false, child: Slider(value: 1, onChanged: (_) {})),
          GestureDetector(
            excludeFromSemantics: true,
            onTap: () => debugPrint('background'),
            child: const Text('decoration'),
          ),
          GestureDetector(
            onTap: () {
              FocusManager.instance.primaryFocus?.unfocus();
            },
            child: const Text('dismiss'),
          ),
          InkWell(
            onTap: () => FocusScope.of(context).requestFocus(new FocusNode()),
            child: const Text('dismiss too'),
          ),
          GestureDetector(
            onTap: () => FocusScope.of(context).unfocus(),
            onLongPress: () => Navigator.of(context).pop(),
            child: const Text('hold to close'),
          ),
          GestureDetector(
            onTap: () {
              FocusScope.of(context).unfocus();
              Navigator.of(context).pop();
            },
            child: const Text('close'),
          ),
        ],
      ),
    );
  }
}
