import 'package:go_router/go_router.dart';

enum AppRoute {
  home,
  a,
  b,
  c,
  d;

  String get toPath => '/$name';
}

final router = GoRouter(routes: [
  GoRoute(path: AppRoute.home.toPath, builder: (c, s) => const HomePage()),
  GoRoute(path: AppRoute.a.toPath, builder: (c, s) => const PageA()),
  GoRoute(path: AppRoute.b.toPath, builder: (c, s) => const PageB()),
  GoRoute(path: AppRoute.c.toPath, builder: (c, s) => const PageC()),
  GoRoute(path: AppRoute.d.toPath, builder: (c, s) => const PageD()),
]);

// The destination is decided by a function, not written at the call.
AppRoute destinationFor({required bool hasCustomer}) => hasCustomer ? AppRoute.a : AppRoute.b;

class HomePage extends StatelessWidget {
  const HomePage({super.key});
  @override
  Widget build(BuildContext context) => Column(children: [
        TextButton(onPressed: () => context.push(destinationFor(hasCustomer: ready).toPath), child: const Text('a or b')),
        TextButton(onPressed: () => context.push(_route(kind).toPath), child: const Text('c or d')),
        // Not a function of the project: nothing to read, and the scan says so.
        TextButton(onPressed: () => context.push(resolve(kind)), child: const Text('unknown')),
      ]);

  AppRoute _route(Kind kind) {
    switch (kind) {
      case Kind.x:
        return AppRoute.c;
      case Kind.y:
        return AppRoute.d;
    }
  }
}

class PageA extends StatelessWidget {}
class PageB extends StatelessWidget {}
class PageC extends StatelessWidget {}
class PageD extends StatelessWidget {}
