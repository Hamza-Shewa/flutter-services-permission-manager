import 'package:go_router/go_router.dart';

enum AppRoute {
  home,
  list,
  details,
  result,
  done,
  other;

  String get toPath => '/$name';
}

extension NavigationHelper on BuildContext {
  /// go_router has no popUntil: the project pops until the location matches.
  void popUntilPath(BuildContext context, String routePath) {
    final router = GoRouter.of(context);
    while (router.routerDelegate.currentConfiguration.matches.last.matchedLocation != routePath) {
      if (!router.canPop()) {
        return;
      }
      router.pop();
    }
  }

  /// Goes back to one route and opens another: each argument has its own kind.
  void popUntilThenPush(BuildContext context, AppRoute untilRoute, AppRoute pushRoute) {
    popUntilPath(context, untilRoute.toPath);
    push(pushRoute.toPath);
  }

  void backTo(AppRoute target) {
    Navigator.popUntil(this, ModalRoute.withName(target.toPath));
  }
}

final router = GoRouter(initialLocation: AppRoute.home.toPath, routes: [
  GoRoute(path: AppRoute.home.toPath, builder: (c, s) => const HomePage()),
  GoRoute(path: AppRoute.list.toPath, builder: (c, s) => const ListPage()),
  GoRoute(path: AppRoute.details.toPath, builder: (c, s) => const DetailsPage()),
  GoRoute(path: AppRoute.result.toPath, builder: (c, s) => const ResultPage()),
  GoRoute(path: AppRoute.done.toPath, builder: (c, s) => const DonePage()),
  GoRoute(path: AppRoute.other.toPath, builder: (c, s) => const OtherPage()),
]);

class ResultPage extends StatelessWidget {
  const ResultPage({super.key});

  @override
  Widget build(BuildContext context) => Column(children: [
        TextButton(
          onPressed: () => Navigator.popUntil(context, ModalRoute.withName(AppRoute.list.toPath)),
          child: const Text('back to the list'),
        ),
        TextButton(
          onPressed: () => Navigator.of(context).popUntil((route) => route.settings.name == AppRoute.home.toPath),
          child: const Text('back home'),
        ),
        // Names no route: nothing to draw and nothing to report.
        TextButton(
          onPressed: () => Navigator.of(context).popUntil((route) => route.isFirst),
          child: const Text('back to the start'),
        ),
      ]);
}

class DonePage extends StatelessWidget {
  const DonePage({super.key});

  @override
  Widget build(BuildContext context) => Column(children: [
        TextButton(onPressed: () => context.popUntilPath(context, AppRoute.details.toPath), child: const Text('details')),
        TextButton(onPressed: () => context.popUntilThenPush(context, AppRoute.list, AppRoute.other), child: const Text('list, then other')),
        TextButton(onPressed: () => context.backTo(AppRoute.home), child: const Text('home')),
        // The route popped to is named, but not readable.
        TextButton(onPressed: () => Navigator.popUntil(context, ModalRoute.withName(target)), child: const Text('?')),
        // The predicate of a push says what stays below, not where the call leads.
        TextButton(
          onPressed: () => Navigator.pushNamedAndRemoveUntil(context, '/other', ModalRoute.withName('/home')),
          child: const Text('other, above home'),
        ),
      ]);
}

class HomePage extends StatelessWidget {}
class ListPage extends StatelessWidget {}
class DetailsPage extends StatelessWidget {}
class OtherPage extends StatelessWidget {}
