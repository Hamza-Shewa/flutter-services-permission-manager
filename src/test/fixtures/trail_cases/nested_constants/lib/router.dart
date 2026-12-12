import 'package:go_router/go_router.dart';

class Routes {
  static const home = '/home';
  // Relative: only a path together with the route it is nested in.
  static const details = 'details';
  static const detailsName = 'details-name';
  static const greeting = 'Hello';
}

final router = GoRouter(routes: [
  GoRoute(
    path: Routes.home,
    builder: (c, s) => const HomePage(),
    routes: [
      GoRoute(path: Routes.details, name: Routes.detailsName, builder: (c, s) => const DetailsPage()),
      GoRoute(path: 'edit/:id', builder: (c, s) => const EditPage()),
    ],
  ),
]);

class HomePage extends StatelessWidget {
  const HomePage({super.key});
  @override
  Widget build(BuildContext context) => Column(children: [
    TextButton(onPressed: () => context.goNamed(Routes.detailsName), child: const Text('by name constant')),
    TextButton(onPressed: () => context.go('/home/details'), child: const Text('by literal path')),
    TextButton(onPressed: () => context.go('${Routes.home}/edit/42'), child: const Text('by interpolated constant')),
    TextButton(onPressed: () => context.go('/home/edit/42'), child: const Text('by literal with a parameter')),
    // A string constant that is no route: nothing to resolve, and the scan says so.
    TextButton(onPressed: () => context.go(Routes.greeting), child: const Text('not a route')),
  ]);
}

class DetailsPage extends StatelessWidget {
  const DetailsPage({super.key});
  @override
  Widget build(BuildContext context) => Container();
}

class EditPage extends StatelessWidget {
  const EditPage({super.key});
  @override
  Widget build(BuildContext context) => Container();
}
