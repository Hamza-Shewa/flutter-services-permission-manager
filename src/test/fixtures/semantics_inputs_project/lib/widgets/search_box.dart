import 'package:flutter/material.dart';

class SearchBox extends StatelessWidget {
  const SearchBox({super.key});

  @override
  Widget build(BuildContext context) {
    return Semantics(
      identifier: 'search.box',
      child: GestureDetector(
        onTap: () {},
        child: TextField(
          decoration: InputDecoration(
            suffixIcon: IconButton(onPressed: () {}, icon: const Icon(Icons.clear)),
          ),
        ),
      ),
    );
  }
}
