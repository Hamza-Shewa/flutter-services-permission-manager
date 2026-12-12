import '../../shared/faq_link.dart';

class OtherPage extends StatelessWidget {
  const OtherPage({super.key});
  @override
  Widget build(BuildContext context) => _View();

  void _more(BuildContext context) => showModalBottomSheet(context: context, builder: (_) => const _Sheet());
}

// Same private name as in home_page.dart, a different class.
class _View extends StatelessWidget {
  @override
  Widget build(BuildContext context) => const FaqLink();
}

// Same private name as the page in router.dart; this one is not a route and nobody builds it.
class _Landing extends StatelessWidget {
  @override
  Widget build(BuildContext context) => TextButton(onPressed: () => context.go('/signup'), child: const Text('x'));
}

// Each page has its own private sheet of the same name.
class _Sheet extends StatelessWidget {
  const _Sheet();
  @override
  Widget build(BuildContext context) => Container();
}
