import 'package:flutter/material.dart';

class InnerIdentifier extends StatelessWidget {
  const InnerIdentifier({super.key, required this.focusNode});

  final FocusNode focusNode;

  @override
  Widget build(BuildContext context) {
    return GestureDetector(
      onTap: focusNode.requestFocus,
      child: Padding(
        padding: const EdgeInsets.all(8),
        child: Semantics(
          identifier: 'inner.otp_field',
          child: TextField(focusNode: focusNode, onChanged: (value) {}),
        ),
      ),
    );
  }
}
