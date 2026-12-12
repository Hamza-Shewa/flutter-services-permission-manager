import 'package:flutter/widgets.dart';

class MenuModel {
  const MenuModel({required this.title, required this.onTap});

  final String title;
  final VoidCallback onTap;
}

class BadgeModel extends MenuModel {
  const BadgeModel({required super.title, required super.onTap});
}
