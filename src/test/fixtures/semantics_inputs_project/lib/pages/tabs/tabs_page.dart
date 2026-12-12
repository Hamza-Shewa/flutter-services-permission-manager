import 'package:flutter/material.dart';

class TabsPage extends StatelessWidget {
  const TabsPage({super.key});

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        bottom: TabBar(tabs: const [Tab(text: 'A')], onTap: (index) {}),
        actions: [
          PopupMenuButton<int>(
            itemBuilder: (context) => [
              PopupMenuItem<int>(value: 1, onTap: () {}, child: const Text('Rename')),
            ],
          ),
        ],
      ),
      body: TextButton(onPressed: () {}, child: const Text('Body')),
    );
  }
}
