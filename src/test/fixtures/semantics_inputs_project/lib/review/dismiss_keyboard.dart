import 'package:flutter/material.dart';

class DismissKeyboardPage extends StatelessWidget {
  const DismissKeyboardPage({super.key});

  @override
  Widget build(BuildContext context) {
    return Semantics(
      identifier: 'search_page.body',
      child: GestureDetector(
        onTap: () => FocusScope.of(context).unfocus(),
        child: Scaffold(
          body: Column(
            children: [
              const Text('Search'),
              TextField(onChanged: (value) {}),
            ],
          ),
        ),
      ),
    );
  }
}
