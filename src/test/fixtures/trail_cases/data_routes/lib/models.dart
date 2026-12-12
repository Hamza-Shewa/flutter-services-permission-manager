import 'router.dart';

/// A drawer entry: the route is a path held in a field and navigated later.
class MenuItem {
  final String title;
  final String path;
  final bool useGo;

  const MenuItem({required this.title, required this.path, this.useGo = false});
}

/// The field holds the route enum value itself.
class LinkItem {
  final AppRoute route;

  const LinkItem({required this.route});
}

/// Positional constructor; its objects are written in another file than the one that navigates.
class SettingLink {
  final String label;
  final String target;

  const SettingLink(this.label, this.target);
}

/// A second class with a `path` field that is given routes.
class Shortcut {
  final String path;

  const Shortcut(this.path);
}

final settingLinks = [
  SettingLink('I', AppRoute.i.toPath),
  SettingLink('J', AppRoute.j.toPath),
  SettingLink('External', buildUrl()),
];

final shortcuts = [Shortcut(AppRoute.p.toPath)];
