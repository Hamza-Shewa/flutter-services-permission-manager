class HomePage extends StatelessWidget {
  final String next;
  const HomePage({super.key, this.next = '/b'});
  Widget build(BuildContext context) => Column(children: [
    // One branch is a route, the other a field the scan does not read here: the first is an edge, the second is listed.
    TextButton(onPressed: () => context.go(isNew ? '/a' : next), child: Text('x')),
    TextButton(onPressed: () => context.go(isNew ? '/c' : (vip ? '/d' : '/e')), child: Text('y')),
    TextButton(onPressed: () => context.go(x ? '/f' : y ? '/g' : '/a'), child: Text('z')),
  ]);
}
class APage extends StatelessWidget { const APage({super.key}); Widget build(BuildContext c) => Container(); }
