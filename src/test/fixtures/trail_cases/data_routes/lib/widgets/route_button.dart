import '../router.dart';

/// The route is a constructor parameter: where the button leads is decided where it is built.
class RouteButton extends StatelessWidget {
  final String label;
  final AppRoute appRoute;

  const RouteButton({super.key, required this.label, required this.appRoute});

  @override
  Widget build(BuildContext context) => TextButton(onPressed: () => context.push(appRoute.toPath), child: Text(label));
}

class RouteTile extends StatefulWidget {
  final String path;

  const RouteTile({super.key, this.path = '/home'});

  @override
  State<RouteTile> createState() => _RouteTileState();
}

class _RouteTileState extends State<RouteTile> {
  @override
  Widget build(BuildContext context) => ListTile(onTap: () => context.go(widget.path));
}

/// Nobody passes this one a route the scan can read.
class OpaqueButton extends StatelessWidget {
  final String destination;

  const OpaqueButton({super.key, required this.destination});

  @override
  Widget build(BuildContext context) => TextButton(onPressed: () => context.push(destination), child: const Text('?'));
}
