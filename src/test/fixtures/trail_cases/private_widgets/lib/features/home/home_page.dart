import '../../shared/sign_up_button.dart';

class HomePage extends StatelessWidget {
  const HomePage({super.key});
  @override
  Widget build(BuildContext context) => const _View();

  void _more(BuildContext context) => showModalBottomSheet(context: context, builder: (_) => const _Sheet());
}

// Private wrapper between the page and the shared button.
class _View extends StatelessWidget {
  const _View();
  @override
  Widget build(BuildContext context) => const SignUpButton();
}

// Each page has its own private sheet of the same name.
class _Sheet extends StatelessWidget {
  const _Sheet();
  @override
  Widget build(BuildContext context) => Container();
}
