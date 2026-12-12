import 'package:go_router/go_router.dart';

final router = GoRouter(routes: [
  GoRoute(path: '/', builder: (c, s) => const HomePage()),
  GoRoute(path: '/a', builder: (c, s) => const PageA()),
  GoRoute(path: '/b', builder: (c, s) => const PageB()),
  GoRoute(path: '/c', builder: (c, s) => const PageC()),
  GoRoute(path: '/d', builder: (c, s) => const PageD()),
  GoRoute(path: '/e', builder: (c, s) => const PageE()),
  GoRoute(path: '/f', builder: (c, s) => const PageF()),
  GoRoute(path: '/g', builder: (c, s) => const PageG()),
  GoRoute(path: '/h', builder: (c, s) => const PageH()),
  GoRoute(path: '/i', builder: (c, s) => const PageI()),
  GoRoute(path: '/j', builder: (c, s) => const PageJ()),
]);

class HomePage extends StatelessWidget {
  const HomePage({super.key});
  @override
  Widget build(BuildContext context) => Column(children: [
        if (isAdmin) TextButton(onPressed: () => context.go('/a'), child: const Text('a')),
        if (isGuest) const Text('guest') else TextButton(onPressed: () => context.go('/b'), child: const Text('b')),
        switch (mode) {
          Mode.full => TextButton(onPressed: () => context.go('/c'), child: const Text('c')),
          _ => const SizedBox(),
        },
        TextButton(onPressed: () => context.go(!isNew ? '/d' : '/e'), child: const Text('d or e')),
        TextButton(
          onPressed: () => canReset ?? false ? context.go('/f') : context.go('/g'),
          child: const Text('f or g'),
        ),
        TextButton(onPressed: () => _open(context), child: const Text('h')),
        GestureDetector(onTap: _openStatement, child: const Text('i')),
      ]);

  // Wired to a tap; "Statement" has nothing to do with a state.
  void _openStatement() {
    router.go('/i');
  }

  // Wired nowhere in this file: what triggers it is not known.
  void refreshStatement() {
    router.go('/j');
  }

  void _open(BuildContext context) {
    if (!ready) {
      return;
    }
    if (locked) throw StateError('locked');
    context.go('/h');
  }
}

class PageA extends StatelessWidget {}
class PageB extends StatelessWidget {}
class PageC extends StatelessWidget {}
class PageD extends StatelessWidget {}
class PageE extends StatelessWidget {}
class PageF extends StatelessWidget {}
class PageG extends StatelessWidget {}
class PageH extends StatelessWidget {}
class PageI extends StatelessWidget {}
class PageJ extends StatelessWidget {}
