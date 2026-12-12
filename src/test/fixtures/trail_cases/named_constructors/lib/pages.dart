import 'model.dart';
class MenuPage extends StatelessWidget {
  const MenuPage({super.key});
  static const extras = [Item(title: 'e', path: '/e')];
  Widget build(BuildContext context) {
    final items = [
      const Item(title: 'a', path: '/a'),
      const Item.local(title: 'b', path: '/b'),
      const Item(title: 'c', path: '/c', external: true),
      Item.web('f', '/f'),
    ];
    final mixed = [const Item(title: 'a', path: '/a'), Item.fromJson(json)];
    final others = [const Item(title: 'd', path: '/d')];
    final saved = Item.fromJson(json);
    final withSaved = [const Item(title: 'c', path: '/c'), saved];
    return Column(children: [
      ListView.builder(itemCount: items.length, itemBuilder: (context, index) {
        final item = items[index];
        return ListTile(onTap: () {
          if (item.external) {
            launch(item.path);
          } else {
            context.go(item.path);
          }
        });
      }),
      // shadowed: `items` here is the closure parameter, not the local list
      Builder(builder: (context) {
        return others.map((items) => ListTile(onTap: () => context.go(items.path))).first;
      }),
      for (final item in extras) ListTile(onTap: () => context.push(item.path)),
      for (final entry in mixed) ListTile(onTap: () => context.replace(entry.path)),
      for (final entry in withSaved) ListTile(onTap: () => context.pushReplacement(entry.path)),
      const Link.home(),
    ]);
  }
}
class Link extends StatelessWidget {
  final String route;
  const Link(this.route);
  const Link.home() : route = '/d';
  Widget build(BuildContext context) => TextButton(onPressed: () => context.push(route), child: Text(route));
}
class APage extends StatelessWidget { const APage({super.key}); Widget build(BuildContext c) => Container(); }
class BPage extends StatelessWidget { const BPage({super.key}); Widget build(BuildContext c) => Container(); }
class CPage extends StatelessWidget { const CPage({super.key}); Widget build(BuildContext c) => Container(); }
class DPage extends StatelessWidget { const DPage({super.key}); Widget build(BuildContext c) => Container(); }
class EPage extends StatelessWidget { const EPage({super.key}); Widget build(BuildContext c) => Container(); }
