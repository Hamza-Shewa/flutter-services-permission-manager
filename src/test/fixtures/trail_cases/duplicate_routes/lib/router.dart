import 'package:go_router/go_router.dart';

enum AppRoute {
  home,
  menu;

  String get toPath => '/$name';
}

final router = GoRouter(routes: [
  GoRoute(path: AppRoute.home.toPath, builder: (c, s) => const HomePage()),
  StatefulShellRoute.indexedStack(
    builder: (c, s, shell) => Shell(shell: shell),
    branches: [
      StatefulShellBranch(routes: [
        GoRoute(path: AppRoute.menu.toPath, builder: (c, s) => const MenuPage()),
      ]),
    ],
  ),
  // The same route once more, outside the shell.
  GoRoute(path: AppRoute.menu.toPath, builder: (c, s) => const MenuPage()),
  GoRoute(path: '/about', builder: (c, s) => const AboutPage()),
  GoRoute(path: '/about', builder: (c, s) => const AboutPage()),
]);

class HomePage extends StatelessWidget {
  const HomePage({super.key});
  @override
  Widget build(BuildContext context) => TextButton(onPressed: () => context.go(AppRoute.menu.toPath), child: const Text('Menu'));
}

class MenuPage extends StatelessWidget {
  const MenuPage({super.key});
  @override
  Widget build(BuildContext context) => Container();
}

class AboutPage extends StatelessWidget {
  const AboutPage({super.key});
  @override
  Widget build(BuildContext context) => Container();
}
