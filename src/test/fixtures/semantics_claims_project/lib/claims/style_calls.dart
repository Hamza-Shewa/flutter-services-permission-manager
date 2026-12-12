import 'package:flutter/material.dart';

final appTheme = ThemeData(
  elevatedButtonTheme: ElevatedButtonThemeData(
    style: ElevatedButton.styleFrom(backgroundColor: Colors.black),
  ),
  textButtonTheme: TextButtonThemeData(style: TextButton.styleFrom(elevation: 0)),
);

class StyledButtons extends StatelessWidget {
  const StyledButtons({super.key});

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        Semantics(
          identifier: 'claims.styled.save',
          child: ElevatedButton(
            style: ElevatedButton.styleFrom(elevation: 0),
            onPressed: () {},
            child: const Text('Save'),
          ),
        ),
        ElevatedButton.icon(
          onPressed: () {},
          icon: const Icon(Icons.add),
          label: const Text('Add'),
        ),
        ...ListTile.divideTiles(context: context, tiles: const []),
      ],
    );
  }
}
