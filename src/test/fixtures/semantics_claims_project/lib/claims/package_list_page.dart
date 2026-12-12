import 'package:flutter/material.dart';
import 'package:other_widgets/app_list.dart';

/// This AppList comes from a package: the project class of the same name is not imported here.
class PackageListPage extends StatelessWidget {
  const PackageListPage({super.key});

  @override
  Widget build(BuildContext context) {
    return AppList(itemCount: 3, widgetBuilder: (context, index) => Text('$index'));
  }
}
