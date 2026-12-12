class Tile extends StatelessWidget {
  final String route;
  final bool enabled;
  const Tile({super.key, this.route = '/help', this.enabled = true});
  Widget build(BuildContext context) => ListTile(onTap: () {
    if (enabled) {
      context.push(route);
    }
  });
}
class Outer extends StatelessWidget {
  final String target;
  const Outer({super.key, required this.target});
  Widget build(BuildContext context) => Card(child: Inner(route: target));
}
class Inner extends StatelessWidget {
  final String route;
  const Inner({super.key, required this.route});
  Widget build(BuildContext context) => InkWell(onTap: () => context.go(route));
}
class SheetOpener extends StatefulWidget {
  final Widget content;
  final bool enabled;
  const SheetOpener({super.key, required this.content, this.enabled = true});
  @override
  State<SheetOpener> createState() => _SheetOpenerState();
}
class _SheetOpenerState extends State<SheetOpener> {
  Widget build(BuildContext context) => TextButton(onPressed: () {
    if (widget.enabled) showModalBottomSheet(context: context, builder: (_) => widget.content);
  }, child: Text('x'));
}
class FilterSheet extends StatelessWidget { const FilterSheet({super.key}); Widget build(BuildContext c) => Container(); }
class SortSheet extends StatelessWidget { const SortSheet({super.key}); Widget build(BuildContext c) => Container(); }
