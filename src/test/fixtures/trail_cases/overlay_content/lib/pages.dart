class FilterSheet extends StatelessWidget { const FilterSheet({super.key}); Widget build(BuildContext c) => Container(); }
class SortSheet extends StatelessWidget { const SortSheet({super.key}); Widget build(BuildContext c) => Container(); }
class InfoSheet extends StatelessWidget { const InfoSheet({super.key}); Widget build(BuildContext c) => Container(); }
class HomePage extends StatelessWidget {
  const HomePage({super.key});
  Widget build(BuildContext context) {
    final Widget sheet = isWide ? const FilterSheet() : const SortSheet();
    final info = const InfoSheet();
    return Column(children: [
      TextButton(onPressed: () => showModalBottomSheet(context: context, builder: (_) => sheet), child: Text('a')),
      TextButton(onPressed: () => showModalBottomSheet(context: context, builder: (_) => info), child: Text('b')),
    ]);
  }
}
