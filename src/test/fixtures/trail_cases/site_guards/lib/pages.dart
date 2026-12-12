import 'tiles.dart';
class HomePage extends StatelessWidget {
  const HomePage({super.key});
  Widget build(BuildContext c) => Column(children: [
    const Tile(route: '/a'),
    const Tile(route: '/b', enabled: false),
    const Tile(),
    const Outer(target: '/c'),
    const SheetOpener(content: FilterSheet(), enabled: false),
  ]);
}
class OtherPage extends StatelessWidget {
  const OtherPage({super.key});
  Widget build(BuildContext c) => Column(children: [const Tile(route: '/c'), const SheetOpener(content: SortSheet())]);
}
class APage extends StatelessWidget { const APage({super.key}); Widget build(BuildContext c) => Container(); }
class BPage extends StatelessWidget { const BPage({super.key}); Widget build(BuildContext c) => Container(); }
class CPage extends StatelessWidget { const CPage({super.key}); Widget build(BuildContext c) => Container(); }
class HelpPage extends StatelessWidget { const HelpPage({super.key}); Widget build(BuildContext c) => Container(); }
