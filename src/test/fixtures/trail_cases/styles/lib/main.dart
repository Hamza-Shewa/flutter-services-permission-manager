import 'package:go_router/go_router.dart';

final router = GoRouter(routes: [
  GoRoute(path: '/', builder: (c, s) => HomePage(target: settings.landing)),
  GoRoute(path: '/a', builder: (c, s) => const PageA()),
  GoRoute(path: '/b', builder: (c, s) => const PageB()),
  GoRoute(path: '/c', builder: (c, s) => const PageC()),
]);

extension Nav on BuildContext {
  void pushNavigation(String route) => GoRouter.of(this).push(route);
}

class HomePage extends StatelessWidget {
  const HomePage({super.key, required this.target});
  final String target;
  @override
  Widget build(BuildContext context) => Column(children: [
        TextButton(onPressed: () => context.go('/a'), child: const Text('router call')),
        // The argument starts with a condition, on a line of its own.
        TextButton(
          onPressed: () => context.pushNavigation(
            isTravel
                ? '/a'
                : '/b',
          ),
          child: const Text('helper call'),
        ),
        // A destination the scan cannot read: listed, not dropped.
        TextButton(onPressed: () => context.pushNavigation(target), child: const Text('helper call, unread')),
        TextButton(
          onPressed: () => Navigator.push(context, MaterialPageRoute(builder: (_) => const DetailsPage())),
          child: const Text('imperative'),
        ),
        TextButton(
          onPressed: () => showDialog(context: context, builder: (_) => const InfoDialog()),
          child: const Text('dialog'),
        ),
        TextButton(
          onPressed: () => showDialog(context: context, builder: (_) => AlertDialog(title: const Text('Hi'))),
          child: const Text('dialog of SDK widgets'),
        ),
      ]);
}

class PageA extends StatelessWidget {}
class PageB extends StatelessWidget {}
class PageC extends StatelessWidget {}
class DetailsPage extends StatelessWidget {}
class InfoDialog extends StatelessWidget {}
