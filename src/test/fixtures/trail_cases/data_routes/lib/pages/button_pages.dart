import '../router.dart';
import '../widgets/route_button.dart';

class PageK extends StatelessWidget {
  const PageK({super.key});

  @override
  Widget build(BuildContext context) => Column(children: [
        const RouteButton(label: 'L', appRoute: AppRoute.l),
        const RouteTile(path: '/o'),
        OpaqueButton(destination: config.landing),
      ]);
}

class PageM extends StatelessWidget {
  const PageM({super.key});

  @override
  Widget build(BuildContext context) => Column(children: [
        if (canSeeN) RouteButton(label: 'N', appRoute: AppRoute.n),
        // Not a route the scan can read: this button stays out.
        RouteButton(label: '?', appRoute: chosen),
        // No path given: the tile leads to its default.
        const RouteTile(),
      ]);
}

class LandingPage extends StatelessWidget {
  final AppRoute next;

  const LandingPage({super.key, required this.next});

  @override
  Widget build(BuildContext context) => TextButton(onPressed: () => context.pushNavigation(next), child: const Text('next'));
}
