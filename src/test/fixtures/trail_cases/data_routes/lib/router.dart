import 'package:go_router/go_router.dart';

import 'models.dart';
import 'pages/drawer_page.dart';
import 'pages/links_page.dart';
import 'pages/settings_page.dart';
import 'pages/button_pages.dart';

enum AppRoute {
  home,
  drawer,
  links,
  settings,
  mystery,
  landing,
  k,
  m,
  a,
  b,
  c,
  d,
  e,
  f,
  g,
  h,
  i,
  j,
  l,
  n,
  o,
  p;

  String get toPath => '/$name';
}

extension NavigationHelper on BuildContext {
  void pushNavigation(AppRoute route) => GoRouter.of(this).push(route.toPath);
}

final router = GoRouter(initialLocation: AppRoute.home.toPath, routes: [
  GoRoute(path: AppRoute.home.toPath, builder: (c, s) => const Leaf()),
  GoRoute(path: AppRoute.drawer.toPath, builder: (c, s) => const DrawerPage()),
  GoRoute(path: AppRoute.links.toPath, builder: (c, s) => const LinksPage()),
  GoRoute(path: AppRoute.settings.toPath, builder: (c, s) => SettingsPage(links: settingLinks)),
  GoRoute(path: AppRoute.mystery.toPath, builder: (c, s) => const MysteryPage()),
  // A page that is told its next route by the route table.
  GoRoute(path: AppRoute.landing.toPath, builder: (c, s) => const LandingPage(next: AppRoute.a)),
  GoRoute(path: AppRoute.k.toPath, builder: (c, s) => const PageK()),
  GoRoute(path: AppRoute.m.toPath, builder: (c, s) => const PageM()),
  GoRoute(path: AppRoute.a.toPath, builder: (c, s) => const Leaf()),
  GoRoute(path: AppRoute.b.toPath, builder: (c, s) => const Leaf()),
  GoRoute(path: AppRoute.c.toPath, builder: (c, s) => const Leaf()),
  GoRoute(path: AppRoute.d.toPath, builder: (c, s) => const Leaf()),
  GoRoute(path: AppRoute.e.toPath, builder: (c, s) => const Leaf()),
  GoRoute(path: AppRoute.f.toPath, builder: (c, s) => const Leaf()),
  GoRoute(path: AppRoute.g.toPath, builder: (c, s) => const Leaf()),
  GoRoute(path: AppRoute.h.toPath, builder: (c, s) => const Leaf()),
  GoRoute(path: AppRoute.i.toPath, builder: (c, s) => const Leaf()),
  GoRoute(path: AppRoute.j.toPath, builder: (c, s) => const Leaf()),
  GoRoute(path: AppRoute.l.toPath, builder: (c, s) => const Leaf()),
  GoRoute(path: AppRoute.n.toPath, builder: (c, s) => const Leaf()),
  GoRoute(path: AppRoute.o.toPath, builder: (c, s) => const Leaf()),
  GoRoute(path: AppRoute.p.toPath, builder: (c, s) => const Leaf()),
]);

class Leaf extends StatelessWidget {
  const Leaf({super.key});
}
